"""Embedded confirmation for explicitly opted-in, one-time SBP checkouts."""
import asyncio
import base64
import io
import re
import ssl
from types import SimpleNamespace
from typing import Literal
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import httpx
import qrcode
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi import Path as PathParam

from api.depends import get_session, verify_identity_token
from api.ratelimit import enforce_rate_limit
from .nspk_ca import PEM


class PaymentView:
    """Keep the original SDK object accessible to the native receipt handler."""

    def __init__(self, payment):
        self.payment = payment
        self.confirmation = SimpleNamespace(confirmation_url='/cabinet/sbp/' + str(UUID(payment.id)))

    def __getattr__(self, name):
        return getattr(self.payment, name)


class PortalPaymentSDK:
    def __init__(self, sdk):
        self.sdk = sdk

    def __getattr__(self, name):
        return getattr(self.sdk, name)

    def create(self, body, *args, **kwargs):
        confirmation = body.get('confirmation') or {}
        target = urlsplit(confirmation.get('return_url') or '')
        if ((body.get('payment_method_data') or {}).get('type') != 'sbp'
                or body.get('save_payment_method') or body.get('payment_method_id')
                or confirmation.get('type') != 'redirect' or target.path != '/payment/success'
                or parse_qs(target.query).get('sbp') != ['qr']):
            return self.sdk.create(body, *args, **kwargs)
        params = dict(body, confirmation=dict(confirmation, type='qr'))
        return PaymentView(self.sdk.create(params, *args, **kwargs))


def install():
    # Scope the adapter to this one provider module. Other SDK consumers and
    # Telegram calls without the portal return marker keep the native flow.
    from services.payments.yookassa import service
    if not isinstance(service.YooPayment, PortalPaymentSDK):
        service.YooPayment = PortalPaymentSDK(service.YooPayment)


def qr_image(payload):
    buffer = io.BytesIO()
    qrcode.make(payload).save(buffer, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def nspk_client():
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.load_verify_locations(cadata=PEM)
    return httpx.AsyncClient(verify=ctx, timeout=7, follow_redirects=False)


async def bank_list(payload, platform):
    headers = {'X-CLIENT': 'SubscriptionPortal', 'X-PLATFORM': platform, 'X-PAYLOAD': payload}
    async with nspk_client() as client:
        res = await client.get('https://widget.cbrpay.ru/v1/members', headers=headers)
        res.raise_for_status()
        members = res.json()['members']
    if not isinstance(members, list) or not members:
        raise ValueError('Invalid member directory')
    for member in members:
        link = urlsplit(member['url'])
        if (not member['name'] or not link.netloc or not (link.scheme == 'https' or
                re.fullmatch(r'bank\d+', link.scheme)) or urlsplit(member['logo']).scheme != 'https'):
            raise ValueError('Invalid member details')
    return [{key: member[key] for key in ('name', 'url', 'logo')} for member in members]


def get_router(prefix):
    from api.v2.routes.payment_links import get_link_status
    from database.payments import get_payment_from_db_by_payment_id
    from yookassa import Payment
    router = APIRouter(prefix=prefix + '/sbp')

    @router.get('/logos/{bank}')
    async def logo(bank: str = PathParam(pattern=r'^bank[0-9]{12}$'), identity=Depends(verify_identity_token)):
        # Mobile browsers may lack the national CA. Fetch only fixed NSPK logo paths.
        try:
            async with nspk_client() as client:
                res = await client.get('https://qr.nspk.ru/proxyapp/logo/' + bank + '.png')
                res.raise_for_status()
            if not res.content.startswith(b'\x89PNG\r\n\x1a\n') or len(res.content) > 262144:
                raise ValueError('Invalid logo')
        except (httpx.HTTPError, ValueError):
            raise HTTPException(404, 'Логотип недоступен') from None
        return Response(res.content, media_type='image/png', headers={'Cache-Control': 'private, max-age=86400'})

    @router.get('/{payment_id}')
    async def details(payment_id: UUID, platform: Literal['desktop', 'ios', 'android'],
                      request: Request, response: Response, identity=Depends(verify_identity_token),
                      session=Depends(get_session)):
        response.headers['Cache-Control'] = 'private, no-store'
        await enforce_rate_limit(request, session, bucket='portal_sbp_details', max_per_window=30, window_sec=60)
        key = str(payment_id)
        record = await get_payment_from_db_by_payment_id(session, key)
        if not record or str(record.get('payment_system')).upper() != 'YOOKASSA_SBP':
            raise HTTPException(404, 'Payment not found')
        # Native status verifies billing ownership before reconciling with the provider.
        state = await get_link_status(key, session, identity)
        if state.paid or state.completed or state.status in ('expired', 'canceled'):
            return {'state': 'paid' if state.paid else 'closed'}
        try:
            payment = await asyncio.to_thread(Payment.find_one, key)
        except Exception:
            raise HTTPException(503, 'Не удалось получить платёж из ЮKassa') from None
        if payment.status == 'canceled':
            return {'state': 'closed'}
        if payment.status == 'succeeded':
            return {'state': 'processing'}
        payload = getattr(payment.confirmation, 'confirmation_data', None)
        if not payload or urlsplit(payload).netloc != 'qr.nspk.ru' or urlsplit(payload).scheme != 'https':
            raise HTTPException(409, 'Платёжный QR пока недоступен. Проверьте статус платежа.')
        result = {'state': 'pending', 'amount': payment.amount.value, 'payload': payload,
                  'qr': qr_image(payload), 'members': []}
        if platform != 'desktop':
            try:
                result['members'] = await bank_list(payload, platform)
            except (httpx.HTTPError, KeyError, TypeError, ValueError):
                result['directory_unavailable'] = True
        return result

    return router

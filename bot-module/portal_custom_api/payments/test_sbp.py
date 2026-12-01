"""Exercise the installed provider contract without contacting a bank or a database."""
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from . import sbp


class SbpTests(unittest.IsolatedAsyncioTestCase):
    async def test_native_provider_creates_one_payment_and_persists_native_receipt(self):
        from services.payments.yookassa import service
        key = str(uuid4())
        sdk = MagicMock()
        sdk.create.return_value = MagicMock(id=key, status='pending')
        save = AsyncMock()
        with patch.dict(vars(service), {
            'YooPayment': sbp.PortalPaymentSDK(sdk),
            'resolve_payment_creation_owner': AsyncMock(return_value=service.UserId(123)),
            'capture_payment_checkout': AsyncMock(return_value={}),
            'add_payment': save,
        }):
            url, payment_id = await service.create_sbp_link(
                AsyncMock(), 123, 149, 'RUB', 'https://example.org/payment/success?sbp=qr', None, {})
        self.assertEqual((url, payment_id), ('/cabinet/sbp/' + key, key))
        sdk.create.assert_called_once()
        save.assert_awaited_once()
        payload = sdk.create.call_args.args[0]
        self.assertEqual(payload['confirmation']['type'], 'qr')
        self.assertEqual(payload['payment_method_data']['type'], 'sbp')
        self.assertTrue(payload['capture'])
        self.assertIn('receipt', payload)

    def test_existing_flows_pass_through(self):
        sdk = MagicMock()
        adapter = sbp.PortalPaymentSDK(sdk)
        for method, url, extra in [
            ('sbp', 'https://example.org/payment/success', {}),
            ('sbp', 'https://t.me/example', {}),
            ('bank_card', 'https://example.org/payment/success?sbp=qr', {}),
            ('sbp', 'https://example.org/payment/success?sbp=qr', {'save_payment_method': True}),
        ]:
            body = {'confirmation': {'type': 'redirect', 'return_url': url},
                    'payment_method_data': {'type': method}, **extra}
            self.assertIs(adapter.create(body, 'original-key'), sdk.create.return_value)
            sdk.create.assert_called_with(body, 'original-key')

    async def test_other_account_denied_before_provider_lookup(self):
        from fastapi import HTTPException, Response
        from yookassa import Payment
        check = AsyncMock(side_effect=HTTPException(404, 'Payment not found'))
        with patch('api.v2.routes.payment_links.get_link_status', check), \
                patch('database.payments.get_payment_from_db_by_payment_id', AsyncMock(return_value={'payment_system':'YOOKASSA_SBP'})), \
                patch.object(sbp, 'enforce_rate_limit', AsyncMock()), patch.object(Payment, 'find_one') as find:
            endpoint = sbp.get_router('/example').routes[-1].endpoint
            with self.assertRaises(HTTPException) as exc:
                await endpoint(uuid4(), 'desktop', None, Response(), object(), object())
            self.assertEqual(exc.exception.status_code, 404)
            find.assert_not_called()

    async def test_pending_and_terminal_states(self):
        from fastapi import Response
        from yookassa import Payment
        check = AsyncMock(return_value=SimpleNamespace(paid=False, completed=False, status='pending'))
        payload = 'https://qr.nspk.ru/EXAMPLE'
        payment = SimpleNamespace(status='pending', amount=SimpleNamespace(value='149.00'),
                                  confirmation=SimpleNamespace(confirmation_data=payload))
        directory = AsyncMock(side_effect=ValueError())
        with patch('api.v2.routes.payment_links.get_link_status', check), \
                patch('database.payments.get_payment_from_db_by_payment_id', AsyncMock(return_value={'payment_system':'YOOKASSA_SBP'})), \
                patch.object(sbp, 'enforce_rate_limit', AsyncMock()), patch.object(sbp, 'bank_list', directory), \
                patch.object(Payment, 'find_one', return_value=payment) as find:
            endpoint = sbp.get_router('/example').routes[-1].endpoint
            async def load(platform):
                return await endpoint(uuid4(), platform, None, Response(), object(), object())
            desktop = await load('desktop')
            self.assertTrue(desktop['qr'].startswith('data:image/png;base64,'))
            directory.assert_not_called()
            mobile = await load('ios')
            self.assertTrue(mobile['directory_unavailable'])
            self.assertEqual(mobile['payload'], payload)
            for paid, expected in [(True, 'paid'), (False, 'closed')]:
                check.return_value = SimpleNamespace(paid=paid, completed=True)
                self.assertEqual(await load('desktop'), {'state': expected})
            self.assertEqual(find.call_count, 2)

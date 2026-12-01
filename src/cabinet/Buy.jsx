import { renewalSummary } from '../lib/renewalSummary.js';
import { useEffect, useMemo, useState } from 'react';
import { checkoutBaseline, checkoutReturnUrls, saveCheckout } from '../lib/checkoutReturn.js';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useDebounced, useDocumentTitle, useLoad } from '../lib/hooks.js';
import { date, days, devices as devicesText, rub } from '../lib/format.js';
import { cleanName, loadLandingGroup, siteTariffs, usePublicTariffs } from '../lib/tariffs.js';
import { Button, ErrorBox, Icon, Input, PageHead, Spinner, useConfirm, useToast } from '../ui/index.jsx';
import { InlineSbpPayment, useCheckoutPayment } from './SbpPayment.jsx';
import { PaymentPicker, returnUrls, usePaymentChoice } from './PaymentPicker.jsx';
import PaymentConsents, { usePaymentConsents } from './PaymentConsents.jsx';
import { DeviceStepper, Line, PlanPicker, Step, Summary } from './checkout.jsx';

// Покупка и продление. Цена и скидка — всегда расчёт бота (preview=true ничего не списывает).
export default function Buy() {
  const [params] = useSearchParams();
  const renewId = params.get('renew');
  return <Checkout key={renewId || 'purchase'} renewId={renewId} />;
}

function Checkout({ renewId }) {
  const [params, setParams] = useSearchParams();
  useDocumentTitle(renewId ? 'Продление' : 'Покупка');
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const { config, me } = useAuth();
  const { summary } = useOutletContext();
  const purchaseKeys = useLoad(signal => renewId ? null : api.get('/keys', null, { signal }), [me?.id, renewId]);
  const tariffsState = usePublicTariffs();
  const fromLanding = !renewId && params.get('source') === 'landing';
  const landing = useLoad(signal => fromLanding ? loadLandingGroup(signal) : null, [fromLanding]);
  const renewKey = useLoad(async signal => {
    if (!renewId) return null;
    const [details, keys] = await Promise.all([
      api.get(`/keys/${encodeURIComponent(renewId)}/details`, null, { signal }),
      api.get('/keys', null, { signal }),
    ]);
    const key = keys.find(item => item.client_id === renewId);
    return { ...details, tariff_id: key?.tariff_id ?? null, baseline: checkoutBaseline(keys, renewId) };
  }, [renewId]);

  const currentPlan = tariffsState.data?.find(t => t.id === renewKey.data?.tariff_id);
  const renewalGroup = currentPlan?.group_code;
  const group = fromLanding ? landing.data : renewalGroup && currentPlan.price_rub > 0
    && !['trial', 'discounts', 'discounts_max', 'cold_discounts', 'cold_discounts_max', 'gifts'].includes(renewalGroup)
    ? renewalGroup : undefined;
  const tariffs = useMemo(() => fromLanding && !group ? [] : siteTariffs(tariffsState.data, group), [tariffsState.data, fromLanding, group]);

  const [promo, setPromo] = useState(params.get('promo') || '');
  const promoApplied = params.get('promo') || '';
  const [promoOpen, setPromoOpen] = useState(Boolean(params.get('promo')));
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [retry, setRetry] = useState(0);
  const { paymentId, subscription, openPayment, clearPayment } = useCheckoutPayment(renewId ? 'renew:' + renewId : 'purchase');
  const [paidInvoice, setPaidInvoice] = useState(null);
  const showingReceipt = Boolean(paymentId && paidInvoice === paymentId);
  const [paying, setPaying] = useState(false);
  const storageKey = me?.id ? 'checkout-attempt:'+me.id+':'+(renewId || 'purchase') : null;
  const [pending, setPending] = useState(null);
  const [status, setStatus] = useState('');
  const [retryReference, setRetryReference] = useState(null);
  const [manualReview,setManualReview] = useState(false);
  useEffect(() => {
    try {
      const stored = storageKey ? localStorage.getItem(storageKey) : null;
      setPending(stored);
      setRetryReference(null);
      setStatus('');
    } catch { /* storage disabled */ }
  }, [storageKey]);
  function remember(id) {
    setPending(id);
    try {
      if (storageKey && id) localStorage.setItem(storageKey,id);
      else if (storageKey) localStorage.removeItem(storageKey);
    } catch { /* in-memory state remains available */ }
  }

  const wantedId = params.get('tariff') ?? renewKey.data?.tariff_id;
  const tariff = tariffs.find(t => t.id === Number(wantedId)) ?? (renewId || fromLanding ? null : tariffs[0]);
  const tariffId = tariff?.id;
  const deviceOptions = tariff?.configurable && tariff.device_options?.length ? tariff.device_options : null;
  // A direct link or a quick term switch may precede the original tariff quote.
  const needsBase = Boolean(renewId && currentPlan && tariff && currentPlan.id !== tariffId &&
    deviceOptions && !params.has('devices'));
  const savedBase = useLoad(async signal => {
    if (!needsBase) return null;
    const original = await api.post('/keys/' + encodeURIComponent(renewId) + '/renew',
      { tariff_id: currentPlan.id, autopay_consent: false }, { query: { preview: true }, signal });
    return original.new_device_limit ?? null;
  }, [needsBase, renewId, currentPlan?.id]);
  const preferredCount = params.get('devices') ?? (renewId ? savedBase.data : 1);
  const count = preferredCount == null ? null : Number(preferredCount);
  const useSavedConfig = Boolean(renewId && tariff && tariffId === renewKey.data?.tariff_id && !params.has('devices'));
  const missingLimit = !useSavedConfig && renewId && deviceOptions && !deviceOptions.includes(count);
  const deviceCount = deviceOptions
    ? (deviceOptions.includes(count) ? count : deviceOptions[0])
    : ((renewId && tariffId === renewKey.data?.tariff_id ? renewKey.data?.device_limit : null) ?? tariff?.device_limit ?? 1);
  const selectedLimit = !useSavedConfig && deviceOptions ? deviceCount : undefined;

  function selectParam(name, value) {
    const next = new URLSearchParams(params);
    if (value === '') next.delete(name);
    else next.set(name, String(value));
    setParams(next, { replace: true });
  }

  const ready = Boolean(tariff && !missingLimit && (!renewId || renewKey.data));
  const body = useMemo(() => ready ? ({
    tariff_id: tariffId,
    selected_device_limit: selectedLimit,
    coupon_code: promoApplied || undefined,
    autopay_consent: false,
  }) : null, [ready, tariffId, selectedLimit, promoApplied]);
  const debouncedBody = useDebounced(body, 200);
  const path = renewId ? `/keys/${encodeURIComponent(renewId)}/renew` : '/tariffs/purchase';

  useEffect(() => {
    if (showingReceipt || !debouncedBody || debouncedBody !== body) return undefined;
    const controller = new AbortController();
    setPreviewError(null);
    api.post(path, debouncedBody, { signal: controller.signal, query: { preview: true } })
      .then((res) => { if (!controller.signal.aborted) setPreview({ ...res, _coupon: debouncedBody.coupon_code || '', _request: JSON.stringify(debouncedBody), _path: path }); })
      .catch((err) => { if (err.name !== 'AbortError') { setPreview(null); setPreviewError(err); } });
    return () => controller.abort();
  }, [body, debouncedBody, path, renewId, retry, config, showingReceipt]);

  const stale = !preview || preview._request !== JSON.stringify(body) || preview._path !== path;
  const quote = !stale && renewId ? preview : null;
  const baseLimit = useSavedConfig ? quote?.new_device_limit ?? null : missingLimit ? null : deviceCount;
  const finalLimit = quote ? quote.carried_device_limit ?? quote.new_device_limit ?? tariff?.device_limit : baseLimit;
  const deviceLabel = finalLimit == null ? 'По условиям тарифа' : finalLimit === 0 ? 'Без лимита устройств' : devicesText(finalLimit);
  const toPay = preview?.payment_required ? preview.required_amount_rub : 0;
  const choice = usePaymentChoice(toPay, stale ? null : preview);
  const consent = usePaymentConsents(choice, `${path}:${JSON.stringify(body)}:${preview?.final_price_rub}:${toPay}`);
  const promoState = !promoApplied ? null : stale ? 'checking' : preview.applied_coupon_code ? 'ok' : 'bad';
  const total = preview ? (toPay > 0 ? choice.gross : 0) : null;
  const couponsOn = config?.features?.coupon_enabled !== false;

  // Продление: новая дата окончания = максимум(сейчас, текущий конец) + срок тарифа.
  // Смена тарифа (другие устройства/срок): бот пересчитывает остаток текущей подписки.
  const sw = renewId && preview && !stale && preview.is_switch ? preview : null;
  const credit = sw ? Number(sw.credit_to_balance_rub || 0) : 0;
  const refund = sw ? Number(sw.refund_to_balance_rub || 0) : 0;
  const netCost = preview ? Math.max(0, Number(preview.final_price_rub || 0)) : 0;
  const renewal = renewId && renewKey.data && tariff && !stale
    ? renewalSummary(preview, tariff.duration_days, renewKey.data.expiry_time) : null;
  const newExpiry = renewal?.end;
  const externalMayKeepExpiry = sw && toPay > 0 && newExpiry < Number(renewKey.data?.expiry_time);

  const pay = async () => {
    if (!consent.ready || stale || paying || (pending && retryReference !== pending) || !storageKey) return;
    // Another tab may have submitted since this checkout opened.
    try {
      const other = localStorage.getItem(storageKey);
      if (other && other !== retryReference) { setPending(other); return; }
    } catch { /* storage disabled */ }
    const reference = retryReference || crypto.randomUUID();
    setRetryReference(null);
    remember(reference);
    setPaying(true);
    try {
      const endpoint = '/portal/checkout/'+reference+(renewId ? '/renew/'+encodeURIComponent(renewId) : '/purchase');
      const res = await api.post(endpoint, {
        ...body, ...consent.payload, provider_id: toPay ? choice.provider : undefined, accepted_gross_amount: toPay ? choice.acceptedGross : undefined, ...checkoutReturnUrls(returnUrls(choice.provider), reference),
      });
      if (!res || typeof res !== 'object') throw new Error('Сервер не подтвердил результат операции');
      if (res.receipt_state) { setPaying(false); return; }
      if (typeof res.ok !== 'boolean') throw new Error('Неизвестный результат операции');
      remember(null);
      if (res.payment_url) {
        const baseline = renewId ? renewKey.data?.baseline : checkoutBaseline(purchaseKeys.data);
        saveCheckout(me.id, reference, baseline);
        openPayment(res.payment_url, { baseline, tariffId });
        return;
      }
      if (res.ok === false) throw new Error(res.message || 'Не удалось оформить');
      toast(res.message || (renewId ? 'Подписка продлена' : 'Подписка оформлена'));
      summary.reload(true);
      navigate('/cabinet', { replace: true });
    } catch (err) {
      if ([401,403,404,409,422,429].includes(err.status)) remember(null);
      if (err.data?.detail?.code === 'single_subscription') setPreviewError(err);
      else toast.error(err);
      setPaying(false);
    }
  };

  const payment = paymentId && <InlineSbpPayment id={paymentId} onPaymentReceived={setPaidInvoice} subscription={subscription} doneLabel="В личный кабинет" onDone={paid => {
    if (paid) { summary.reload(true); navigate('/cabinet', { replace: true }); }
    else { clearPayment(); setPaying(false); }
  }} />;

  if (!payment && pending && !paying && retryReference !== pending) {
    const messages = {unconfirmed:'Результат требует сверки. Сообщите поддержке номер операции.', processing:'Бот ещё не подтвердил результат. Сохраните номер операции для поддержки.',
      payment_created:'Платёж создан. Подтверждение от кассы пока не получено.',
      not_found:'Бот пока не получил запрос. Можно безопасно повторить с тем же номером.',
      completed:'Операция выполнена.', paid:'Оплата подтверждена.', declined:'Операция отклонена.'};
    const check = async () => {
      try {
        const result = await api.get('/portal/checkout/'+pending);
        setStatus(result.state);
        setManualReview(result.manual_review === true);
        if (['paid','completed','declined'].includes(result.state)) {
          toast(messages[result.state]); remember(null); navigate('/cabinet/payments');
        }
      } catch (err) { toast.error(err); }
    };
    return <><PageHead back="/cabinet" title="Проверка оплаты" subtitle={messages[status] || 'Сначала проверьте результат предыдущей попытки.'}/>
      <p>Номер операции <code>{pending}</code></p>
      <div className="row"><Button onClick={check}>Проверить статус</Button>
      {status==='not_found' && <Button variant="secondary" onClick={() => { setRetryReference(pending); setStatus(''); }}>Вернуться к расчёту</Button>}
      <Button variant="ghost" to="/cabinet/payments">История платежей</Button>
      <Button variant="ghost" to="/cabinet/support">Поддержка</Button>
      {manualReview && <Button variant="ghost" onClick={async () => {
        if (await confirm({title:'Сверка с поддержкой завершена?', text:'Закройте проверку, только если поддержка подтвердила результат. Новая покупка оплачивается отдельно.',confirmText:'Закрыть проверку'})) {
          remember(null); setStatus(''); setManualReview(false); navigate('/cabinet');
        }
      }}>Завершить после сверки</Button>}</div></>;
  }
  if (!payment && !renewId && previewError?.data?.detail?.code === 'single_subscription') return <>
    <PageHead title="У вас уже есть подписка" subtitle="Откройте её в личном кабинете, чтобы посмотреть условия и продлить срок." />
    <div className="row"><Button to="/cabinet">Мои подписки</Button>
      <Button variant="secondary" onClick={() => setRetry(n => n + 1)}>Проверить снова</Button></div>
  </>;
  if (tariffsState.error) return payment || <ErrorBox error={tariffsState.error} />;
  if (!tariffsState.data || (renewId && renewKey.loading)) return <Spinner />;
  if (renewKey.error) return payment || <ErrorBox error={renewKey.error} onRetry={renewKey.reload} />;
  if (fromLanding && landing.loading) return <Spinner />;
  if (fromLanding && landing.error) return payment || <ErrorBox error={landing.error} onRetry={landing.reload} />;
  if (!tariffs.length) return payment || <PageHead back="/cabinet" title="Нет доступных тарифов" />;
  const rk = renewKey.data;

  const button = <Button size="lg" className="btn-block pay-btn" busy={paying} disabled={!consent.ready || !preview || stale || previewError || (toPay > 0 && !choice.provider)} onClick={pay} iconRight="arrow">
    {toPay > 0 ? 'Перейти к оплате' : sw ? (refund > 0 ? 'Сменить тариф' : 'Сменить тариф с баланса') : renewId ? 'Продлить с баланса' : 'Оформить с баланса'}
  </Button>;

  let n = 0;
  return <div className="checkout">
    {!showingReceipt && <PageHead back="/cabinet" title={renewId ? 'Продление подписки' : 'Новая подписка'}
      subtitle={renewId ? 'Выберите параметры и проверьте новый срок перед оплатой.' : 'Трафик без ограничений и все локации. Подписка появится сразу после оплаты.'} />}

    {!showingReceipt && rk && <div className="renew-strip card">
      <span className="sub-card-icon"><Icon name="shield" size={20} /></span>
      <div className="cell-main"><strong>{rk.alias || cleanName(rk.tariff_name) || 'Подписка'}</strong><span>сейчас до {date(rk.expiry_time)}</span></div>
      {newExpiry && <div className="renew-arrow"><Icon name="arrow" size={16} /><div className="cell-main"><strong className="tone-ok">до {date(newExpiry)}</strong><span>по расчёту бота</span></div></div>}
    </div>}

    <div className={showingReceipt ? 'checkout-receipt-layout' : 'checkout-grid'}>
      {!showingReceipt && <div className="stack" inert={Boolean(paymentId)} style={{ gap: 16 }}>
        <Step n={++n} title="Срок" hint="Чем дольше — тем дешевле месяц" done={Boolean(tariff)}>
          {fromLanding && !tariff && <p className="muted">Выбранный на лендинге тариф больше недоступен. Выберите другой.</p>}
          {renewId && !tariff && <p className="muted">Прежний тариф недоступен для выбора. Выберите новый тариф для продления.</p>}
          <PlanPicker tariffs={tariffs} value={tariffId} onChange={id => {
            if (id === tariffId) return;
            const next = new URLSearchParams(params);
            next.set('tariff', String(id));
            // Preserve the quoted base, excluding devices bought as add-ons.
            if (renewId && useSavedConfig && baseLimit != null) next.set('devices', String(baseLimit));
            setParams(next, { replace: true });
          }} />
        </Step>
        {deviceOptions && (missingLimit || deviceOptions.length > 1) && <Step n={++n} title="Устройства" hint={renewId ? 'Базовый лимит подписки' : deviceLabel} done={baseLimit != null && !missingLimit}>
          <DeviceStepper options={deviceOptions} value={baseLimit} onChange={n => selectParam('devices', n)} />
          {missingLimit && <p className="field-hint">Выберите базовый лимит для этого тарифа.</p>}
        </Step>}
        {ready && couponsOn && <Step n={++n} title="Промокод" hint="Необязательно" done={promoState === 'ok'}
          aside={<button type="button" className="btn btn-link" aria-controls="checkout-promo" aria-expanded={promoOpen} onClick={() => setPromoOpen(!promoOpen)}>{promoOpen ? 'Свернуть' : promoApplied ? 'Показать код' : 'У меня есть код'}</button>}>
          <div id="checkout-promo" className="expand-track" data-expanded={promoOpen} inert={!promoOpen}>
            <div className="expand-clip"><div className="checkout-promo-fields">
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); selectParam('promo', promo.trim().toUpperCase()); }}>
              <Input aria-label="Промокод" placeholder="Введите промокод" value={promo} autoComplete="off" spellCheck="false"
                readOnly={Boolean(promoApplied)} className={promoState ? `promo-${promoState}` : ''}
                onChange={(e) => setPromo(e.target.value.toUpperCase().replace(/\s/g, ''))} />
              {promoApplied
                ? <Button variant="secondary" onClick={() => { setPromo(''); selectParam('promo', ''); }}>Убрать</Button>
                : <Button type="submit" variant="secondary" disabled={!promo.trim()}>Применить</Button>}
            </form>
            <div className="expand-track" data-expanded={Boolean(promoState)}><div className="expand-clip"><p className={`promo-status promo-status-${promoState}`} role="status">
              {promoState === 'checking' && <><span className="spinner spinner-sm" />Проверяем промокод…</>}
              {promoState === 'ok' && <>✓ Скидка {rub(preview.discount_rub)} применена</>}
              {promoState === 'bad' && <>Код не даёт скидку на эту покупку. Промокоды на баланс или дни активируйте на главной.</>}
            </p></div></div>
            </div></div>
          </div>
        </Step>}
        {ready && toPay > 0 && <Step n={++n} title="Способ оплаты" hint={choice.fee ? `комиссия кассы ${rub(choice.fee)}` : 'без комиссии'} done={Boolean(choice.provider)}>
          <PaymentPicker choice={choice} />
        </Step>}
      </div>}

      {(ready || payment) && <Summary payment={payment} eyebrow={sw ? 'Смена тарифа' : renewId ? 'Продление' : 'Service Portal'}
        consents={<PaymentConsents consent={consent} />}
        extra={sw && <div className="switch-note">
          <Icon name="refresh" size={18} />
          <p>Параметры подписки меняются{renewKey.data?.device_limit && deviceOptions && renewKey.data.device_limit !== deviceCount ? ` (${devicesText(renewKey.data.device_limit)} → ${deviceCount})` : ''}.
            {' '}{renewal?.note}
            {externalMayKeepExpiry && ' При оплате через некоторые кассы бот сохраняет прежнюю дату окончания, если она позже.'}</p>
        </div>} title={tariff ? days(tariff.duration_days) : '—'}
        features={[deviceLabel, 'Трафик без ограничений', 'Все локации и протоколы']}
        total={previewError || stale ? null : total} button={button}
        note={`После оплаты вы вернётесь на сайт, а подписка ${renewId ? 'продлится' : 'появится в кабинете'} автоматически.`}>
        {previewError ? <ErrorBox error={previewError} /> : stale ? <div className="skeleton" style={{ height: 64 }} /> : <>
          <Line label={sw ? 'Новый тариф' : 'Стоимость'} value={rub(preview.base_price_rub)} />
          {quote && finalLimit != null && <Line label="Устройств после продления" value={finalLimit === 0 ? 'Без лимита' : finalLimit} />}
          {quote?.carried_addons_rub > 0 && <Line label="В том числе перенос докупленных опций" value={rub(quote.carried_addons_rub)} />}
          {preview.discount_rub > 0 && <Line label={`Промокод ${preview.applied_coupon_code || ''}`} value={`−${rub(preview.discount_rub)}`} tone="ok" />}
          {credit > 0 && <Line label="Остаток текущей подписки" value={`−${rub(Math.min(credit, preview.base_price_rub - (preview.discount_rub || 0)))}`} tone="ok" />}
          {sw?.credit_days > 0 && <Line label="Остаток пересчитан в дни" value={`+${days(sw.credit_days)}`} tone="ok" />}
          {refund > 0 && <Line label="Вернётся на баланс" value={`+${rub(refund)}`} tone="ok" />}
          {netCost - toPay > 0 && <Line label="С баланса" value={`−${rub(netCost - toPay)}`} />}
          {choice.fee > 0 && toPay > 0 && <Line label="Комиссия кассы" value={rub(choice.fee)} />}
        </>}
      </Summary>}
    </div>
  </div>;
}

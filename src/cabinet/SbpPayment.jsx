import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';
import { useDocumentTitle, useLoad } from '../lib/hooks.js';
import { confirmedSubscription } from '../lib/checkoutReturn.js';
import { date, rub } from '../lib/format.js';
import { Button, Card, ErrorBox, Icon, Spinner } from '../ui/index.jsx';
import mark from './sbp-mark.svg';
import './sbp.css';

function platform() {
  if (/android/i.test(navigator.userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

function memberLogo(url) {
  const match = /^https:\/\/qr\.nspk\.ru\/proxyapp\/logo\/(bank\d{12})\.png$/.exec(url);
  return match ? '/api/portal/sbp/logos/' + match[1] : url;
}

export function useCheckoutPayment(scope) {
  const { me } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const saved = location.state?.sbp;
  const paymentId = me?.id && saved?.owner === me.id && saved.scope === scope ? saved.id : null;

  function setPaymentId(id, subscription) {
    // Restore the same invoice on reload while keeping the checkout URL intact.
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, {
      replace: true, preventScrollReset: true,
      state: { ...location.state, sbp: id ? { id, scope, owner: me.id, subscription } : null },
    });
  }
  function openPayment(address, subscription) {
    const url = new URL(address, window.location.origin);
    const match = url.origin === window.location.origin && /^\/cabinet\/sbp\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/?$/i.exec(url.pathname);
    if (match) setPaymentId(match[1], subscription);
    else window.location.assign(address);
  }
  return { paymentId, subscription: paymentId ? saved.subscription : null, openPayment, clearPayment: () => setPaymentId(null) };
}

export function InlineSbpPayment({ id, onDismiss, ...props }) {
  const [open, setOpen] = useState(true);
  const dialog = useRef(null);
  const resume = useRef(null);
  useLayoutEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [open, id]);
  function dismiss() {
    if (onDismiss) onDismiss();
    else {
      setOpen(false);
      requestAnimationFrame(() => resume.current?.focus({ preventScroll: true }));
    }
  }
  return <section className="sbp-inline">
    {!open && <button className="btn btn-primary" type="button" ref={resume} onClick={() => setOpen(true)}>Вернуться к оплате СБП</button>}
    {open && <dialog className="modal sbp-stage" ref={dialog} aria-label="Оплата через СБП"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }}>
      <div className="sbp-stage-head">
        <button type="button" className="btn btn-ghost" onClick={dismiss}><Icon name="back" size={16} />Назад</button>
        <img src={mark} width="26" height="26" alt="СБП" />
      </div>
      <Payment key={id} id={id} {...props} />
    </dialog>}
  </section>;
}

function Payment({ id, onDone, doneLabel, subscription, paidMessage = 'Оплата подтверждена' }) {
  const device = platform();
  const details = useLoad(signal => api.get('/portal/sbp/' + encodeURIComponent(id), { platform: device }, { signal }), [id, device]);
  const [terminal, setTerminal] = useState(null);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [search, setSearch] = useState('');
  const info = details.data;
  const state = terminal || info?.state;
  const pending = state === 'pending' || state === 'processing';

  const [result, setResult] = useState(null);
  const awaitingSubscription = state === 'paid' && Boolean(subscription?.baseline) && !result;
  useEffect(() => {
    if (!pending && !awaitingSubscription) return undefined;
    const controller = new AbortController();
    let busy = false;
    async function check() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        if (awaitingSubscription) {
          const keys = await api.get('/keys', null, { signal: controller.signal });
          if (!controller.signal.aborted) {
            setResult(confirmedSubscription(subscription, keys));
            setStatusUnavailable(false);
          }
          return;
        }
        const status = await api.get('/payment-links/' + encodeURIComponent(id), {}, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setStatusUnavailable(false);
        if (status.paid) setTerminal('paid');
        else if (status.completed || ['expired','canceled','cancelled','failed'].includes(status.status)) setTerminal('closed');
      } catch {
        if (!controller.signal.aborted) setStatusUnavailable(true);
      } finally { busy = false; }
    }
    if (awaitingSubscription) void check();
    const timer = setInterval(check, awaitingSubscription ? 5000 : 12000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [id, pending, awaitingSubscription, subscription]);

  if (details.loading && !info) return <Spinner />;
  if (details.error) return <div className="sbp-checkout"><ErrorBox error={details.error} /><Button onClick={() => details.reload()}>Повторить проверку</Button></div>;
  const members = info?.members?.filter(bank => bank.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) || [];
  return <Card className="sbp-checkout">
    <div className="sbp-heading"><h1>Оплата через СБП</h1></div>
    {info?.amount && <strong className="sbp-amount">{rub(Number(info.amount))}</strong>}
    <div role="status" aria-live="polite">
      {state === 'paid' && <div className="sbp-result">
        <Icon name="check" size={24} />
        <div><strong>{result?.title || paidMessage}</strong>
          {result ? <p>Подписка действует до {date(result.expiry)}.</p>
            : subscription?.baseline && <p>{statusUnavailable ? 'Восстанавливаем связь с кабинетом.' : 'Проверяем обновление подписки.'} Новый срок появится в кабинете.</p>}
        </div>
      </div>}
      {state === 'closed' && 'Платёж закрыт. Проверьте его в истории платежей.'}
      {state === 'processing' && 'Банк подтвердил оплату. Ожидаем зачисления.'}
      {statusUnavailable && pending && 'Проверяем связь с кассой. Статус обновится автоматически.'}
    </div>
    {state === 'pending' && (device === 'desktop' ? <>
      <img className="sbp-code" src={info.qr} alt="QR-код для оплаты через СБП" />
      <p>Откройте приложение банка и отсканируйте QR-код.</p>
    </> : <>
      <h2>Выберите банк</h2>
      {info.directory_unavailable ? <>
        <p>Список банков временно недоступен.</p>
        <Button onClick={() => details.reload()}>Загрузить ещё раз</Button>
      </> : <>
        <input type="search" aria-label="Найти банк" placeholder="Найти банк" value={search} onChange={event => setSearch(event.target.value)} />
        <ul className="sbp-banks">{members.map(bank => <li key={bank.url}><a href={bank.url} referrerPolicy="no-referrer">
          <img src={memberLogo(bank.logo)} alt="" width="32" height="32" loading="lazy" referrerPolicy="no-referrer" />
          <span>{bank.name}</span><span aria-hidden="true">→</span>
        </a></li>)}</ul>
        {!members.length && <p>По этому запросу банков не найдено.</p>}
      </>}
      <a href={info.payload} referrerPolicy="no-referrer">Открыть в СБП</a>
    </>)}
    {(state === 'paid' || state === 'closed') && <Button onClick={() => onDone(state === 'paid')}>
      {state === 'paid' ? doneLabel : 'Вернуться'}
    </Button>}
  </Card>;
}

export default function SbpPayment() {
  const { id } = useParams();
  const navigate = useNavigate();
  useDocumentTitle('Оплата через СБП');
  return <InlineSbpPayment key={id} id={id} doneLabel="В личный кабинет"
    onDismiss={() => navigate('/cabinet/payments', { replace: true })}
    onDone={paid => navigate(paid ? '/cabinet' : '/cabinet/payments', { replace: true })} />;
}

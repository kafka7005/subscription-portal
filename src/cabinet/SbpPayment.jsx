import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';
import { useDocumentTitle, useLoad } from '../lib/hooks.js';
import { rub } from '../lib/format.js';
import { Button, Card, ErrorBox, Spinner } from '../ui/index.jsx';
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

  function setPaymentId(id) {
    // Restore the same invoice on reload while keeping the checkout URL intact.
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, {
      replace: true, preventScrollReset: true,
      state: { ...location.state, sbp: id ? { id, scope, owner: me.id } : null },
    });
  }
  function openPayment(address) {
    const url = new URL(address, window.location.origin);
    const match = url.origin === window.location.origin && /^\/cabinet\/sbp\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/?$/i.exec(url.pathname);
    if (match) setPaymentId(match[1]);
    else window.location.assign(address);
  }
  return { paymentId, openPayment, clearPayment: () => setPaymentId(null) };
}

export function InlineSbpPayment({ id, onDone, doneLabel }) {
  const panel = useRef(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'nearest' });
  }, [id]);
  return <section className="sbp-inline" ref={panel} tabIndex={-1} aria-label="Оплата через СБП">
    <Payment key={id} id={id} inline onDone={onDone} doneLabel={doneLabel} />
  </section>;
}

function Payment({ id, inline, onDone, doneLabel }) {
  const device = platform();
  const details = useLoad(signal => api.get('/portal/sbp/' + encodeURIComponent(id), { platform: device }, { signal }), [id, device]);
  const [terminal, setTerminal] = useState(null);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [search, setSearch] = useState('');
  const info = details.data;
  const state = terminal || info?.state;
  const pending = state === 'pending' || state === 'processing';

  useEffect(() => {
    if (!pending) return undefined;
    const controller = new AbortController();
    let busy = false;
    async function check() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const status = await api.get('/payment-links/' + encodeURIComponent(id), {}, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setStatusUnavailable(false);
        if (status.paid) setTerminal('paid');
        else if (status.completed || ['expired','canceled','cancelled'].includes(status.status)) setTerminal('closed');
      } catch {
        if (!controller.signal.aborted) setStatusUnavailable(true);
      } finally { busy = false; }
    }
    const timer = setInterval(check, 12000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [id, pending]);

  if (details.loading && !info) return <Spinner />;
  if (details.error) return <div className="sbp-checkout"><ErrorBox error={details.error} /><Button onClick={() => details.reload()}>Повторить проверку</Button></div>;
  const members = info?.members?.filter(bank => bank.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) || [];
  return <Card className="sbp-checkout">
    <div className="sbp-heading"><img src={mark} width="20" height="20" alt="" /><h1>Оплата через СБП</h1></div>
    {info?.amount && <strong className="sbp-amount">{rub(Number(info.amount))}</strong>}
    <div role="status" aria-live="polite">
      {state === 'paid' && 'Оплата подтверждена'}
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
    {inline && onDone && (state === 'paid' || state === 'closed')
      ? <Button onClick={() => onDone(state === 'paid')}>{state === 'paid' ? doneLabel : 'Вернуться к оформлению'}</Button>
      : (!inline || state === 'paid' || state === 'closed') && <Button variant="ghost" to={state === 'paid' ? '/cabinet' : '/cabinet/payments'}>{state === 'paid' ? 'В личный кабинет' : 'К платежам'}</Button>}
  </Card>;
}

export default function SbpPayment() {
  const { id } = useParams();
  useDocumentTitle('Оплата через СБП');
  return <Payment key={id} id={id} />;
}

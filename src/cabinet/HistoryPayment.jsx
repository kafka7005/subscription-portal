import { useState } from 'react';
import { api } from '../lib/api.js';
import { checkoutReference } from '../lib/checkoutReturn.js';
import { date, dateTime, money, paymentStatusLabel, plural } from '../lib/format.js';
import { useLoad } from '../lib/hooks.js';
import { Button, ErrorBox, KeyValue, Modal, Spinner } from '../ui/index.jsx';
import { InlineSbpPayment } from './SbpPayment.jsx';

const results = {
  purchase: 'Подписка оформлена', renewal: 'Подписка продлена', addons: 'Дополнительные опции применены',
  topup: 'Баланс пополнен', gift: 'Подарок оформлен', review: 'Операцию проверяет поддержка',
};

export default function HistoryPayment({ row, purpose, support, onHelp, onClose, onUpdate }) {
  const [resuming, setResuming] = useState(false);
  const external = row.id > 0 && !['spend', 'gift'].includes(row.provider);
  const sbp = external && row.provider?.toUpperCase() === 'YOOKASSA_SBP' && checkoutReference(row.payment_id);
  const state = useLoad(async signal => {
    const opts = { signal, cache: 'no-store' };
    const checkSbp = sbp && ['pending','waiting','created','processing'].includes(String(row.status).toLowerCase());
    // The SBP endpoint checks ownership and reconciles this invoice before offering its QR.
    const live = checkSbp ? await api.get('/portal/sbp/' + sbp, { platform: 'desktop' }, opts) : null;
    // The native history uses -(1_000_000_000 + event.id) for wallet spend rows.
    const record = external ? 'payment/' + row.id
      : row.provider === 'spend' && row.id < -1000000000 ? 'event/' + (-row.id - 1000000000) : null;
    const details = record ? await api.get('/portal/payment-results/' + record, null, opts).catch(error => {
      if (error.status === 404) return null;
      throw error;
    }) : null;
    const stored = String(details?.status || row.status || '').toLowerCase();
    const status = live?.state === 'closed'
      ? (['refunded','chargebacked','failed','expired','cancelled','canceled'].includes(stored) ? stored : 'closed')
      : live?.state === 'paid' ? 'success' : live?.state || stored;
    const resumable = live?.state === 'pending' && ['pending','waiting','created'].includes(stored);
    const result = live && live.state !== 'paid' ? null : details?.result;
    return { status, resumable, result };
  }, [row.id, sbp]);
  const data = state.data;
  const statusLabel = code => paymentStatusLabel[code] || ({closed:'Счёт закрыт',processing:'Обрабатывается',chargebacked:'Возврат',waiting:'Ожидает',created:'Создан'})[code] || code || 'Нет данных';
  const paid = ['success','succeeded','paid'].includes(data?.status);
  const amount = money(row.amount, row.currency);
  const reference = external ? row.payment_id || String(row.id) : String(row.id);
  const added = data?.result?.extra_devices;
  const outcome = added > 0 ? 'Добавлено ' + added + ' ' + plural(added, 'место', 'места', 'мест') : results[data?.result?.kind];
  const help = () => onHelp({ category: 'payment', subject: 'Вопрос по операции', body: [
    purpose + ' · ' + amount, 'Дата: ' + dateTime(row.createdAt), 'Операция: ' + reference,
    'Статус: ' + statusLabel(data?.status || row.status), outcome,
  ].filter(Boolean).join('\n') });
  return <Modal open onClose={onClose} title={resuming ? 'Продолжить оплату' : 'Подробности операции'}>
    {resuming ? <InlineSbpPayment id={sbp} doneLabel="Посмотреть результат" onDone={() => {
      setResuming(false); state.reload(); onUpdate();
    }} /> : <div className="stack">
      <KeyValue items={[[purpose, amount], ['Дата', dateTime(row.createdAt)], ['Номер операции', reference]]} />
      {state.loading ? <Spinner /> : state.error ? <ErrorBox error={state.error} onRetry={state.reload} /> : data && <>
        <p role="status"><strong>{outcome || statusLabel(data.status)}</strong>
          {data.result?.expiry > 0 && <> · до {date(data.result.expiry)}</>}</p>
        {paid && external && !outcome && <p className="field-hint">Оплата подтверждена. Отдельный результат выдачи по этому счёту не указан.</p>}
        {sbp && data.resumable && <Button onClick={() => setResuming(true)}>Продолжить оплату</Button>}
        <Button size="sm" variant="ghost" onClick={() => { state.reload(); onUpdate(); }}>Обновить статус</Button>
      </>}
      {support && <Button variant="secondary" icon="chat" onClick={help}>Помощь с этой операцией</Button>}
    </div>}
  </Modal>;
}

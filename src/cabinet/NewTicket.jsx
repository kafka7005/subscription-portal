import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useLoad } from '../lib/hooks.js';
import Disclosure from '../ui/Disclosure.jsx';
import { Button, Input, Modal, Select, Textarea, useToast } from '../ui/index.jsx';

const CATEGORIES = [
  { value: 'connection', label: 'Не подключается или медленно' },
  { value: 'payment', label: 'Оплата и продление' },
  { value: 'devices', label: 'Устройства и доступ' },
  { value: 'other', label: 'Другое' },
];

export default function NewTicket({ open, onClose, refId, draft }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [category, setCategory] = useState(draft?.category || 'connection');
  const [subject, setSubject] = useState(draft?.subject || '');
  const [body, setBody] = useState(draft?.body || '');
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState(refId || '');
  const [device, setDevice] = useState('');
  const [app, setApp] = useState('');
  const [diagnostics, setDiagnostics] = useState(false);
  const keys = useLoad((signal) => open ? api.get('/keys', null, { signal }) : null, [open]);
  const ownedKey = keys.data?.find((key) => key.client_id === clientId);
  const devices = useLoad((signal) => open && ownedKey ? api.get(`/keys/${encodeURIComponent(clientId)}/devices`, null, { signal }) : null, [open, ownedKey?.client_id]);
  useEffect(() => { setDevice(''); }, [clientId]);
  const deviceLabel = (row) => [row.device_model || row.model || row.device_name || row.platform || 'Устройство', row.os_version].filter(Boolean).join(' · ');
  const details = [
    ownedKey ? `Подписка: ${ownedKey.client_id}` : null,
    device ? `Устройство: ${device}` : null,
    app.trim() ? `Приложение: ${app.trim()}` : null,
    diagnostics ? `Браузер: ${navigator.userAgent.slice(0, 300)}` : null,
    diagnostics ? `Время: ${new Date().toISOString()}` : null,
  ].filter(Boolean).join('\n');
  const message = [body.trim(), details].filter(Boolean).join('\n\n');
  const submit = async (e) => {
    e.preventDefault();
    if (busy || !body.trim() || message.length > 4000) return;
    setBusy(true);
    try {
      const t = await api.post('/tickets', {
        body: message, category, subject: subject.trim() || CATEGORIES.find((c) => c.value === category)?.label,
        ref_type: ownedKey ? 'key' : undefined, ref_id: ownedKey?.client_id,
      });
      onClose();
      navigate(`/cabinet/support/${t.id}`);
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return <Modal open={open} onClose={onClose} title="Новое обращение">
    <form className="stack" onSubmit={submit}>
      <Select label="Тема" value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORIES} />
      <Select label="Подписка" value={clientId} onChange={(e) => setClientId(e.target.value)} disabled={keys.loading} options={[{value:'',label:'Не относится к подписке'},...(keys.data || []).map((key)=>({value:key.client_id,label:key.alias || key.tariff_name || key.client_id}))]} />
      {keys.error && <p className="field-hint">Не удалось загрузить подписки. Обращение можно отправить без выбора подписки.</p>}
      {ownedKey && <Select label="Устройство" value={device} onChange={(e) => setDevice(e.target.value)} disabled={devices.loading} options={[{value:'',label:'Не выбрано'},...(devices.data?.devices || []).map((row,i)=>({value:`${deviceLabel(row)} (#${i+1})`,label:deviceLabel(row)}))]} />}
      {devices.error && <p className="field-hint">Список устройств недоступен. Можно описать устройство в сообщении.</p>}
      <Input label="Приложение и версия" value={app} maxLength={120} onChange={(e) => setApp(e.target.value)} placeholder="Например: Service Portal, версия 1.0" />
      <Input label="Коротко" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} placeholder="Например: не подключается на iPhone" />
      <Textarea label="Подробности" required value={body} onChange={(e) => setBody(e.target.value)} rows={5}
        placeholder="Что происходит, на каком устройстве и в каком приложении. Скриншот можно прикрепить в чате." />
      <label className="payment-consent"><input type="checkbox" checked={diagnostics} onChange={(e)=>setDiagnostics(e.target.checked)} /><span>Дополнительно приложить версию браузера и время. Без паролей и ссылок подключения.</span></label>
      {diagnostics && <Disclosure label="Какие сведения отправятся"><pre className="admin-event-data">{details}</pre></Disclosure>}
      <Button type="submit" busy={busy} className="btn-block" disabled={!body.trim() || message.length > 4000}>Отправить</Button>
      {message.length > 4000 && <p className="field-hint">Сократите сообщение: вместе с диагностикой допускается 4000 символов.</p>}
    </form>
  </Modal>;
}

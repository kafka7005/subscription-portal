import NewTicket from './NewTicket.jsx';
import Disclosure from '../ui/Disclosure.jsx';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useDocumentTitle, useLoad } from '../lib/hooks.js';
import { relative, ticketStatusLabel, ticketTone } from '../lib/format.js';
import { links } from '../lib/site.js';
import { Badge, Button, Card, Empty, Icon, Loadable, PageHead } from '../ui/index.jsx';

const FAQ = [
  ['VPN не подключается', 'Обновите подписку в приложении (кнопка «Обновить» или потяните список вниз). Не помогло — выберите другую локацию или заново добавьте подписку из кабинета.'],
  ['Оплатил, а подписки нет', 'Обычно она появляется в течение минуты — обновите главную кабинета. Прошло больше 10 минут — напишите нам с датой и суммой платежа.'],
  ['Закончились места для устройств', 'Откройте подписку → «Устройства» и отвяжите лишнее или добавьте устройства к подписке.'],
];

export default function Support() {
  useDocumentTitle('Поддержка');
  const { config } = useAuth();
  const [params, setParams] = useSearchParams();
  const refId = params.get('ref');
  const [open, setOpen] = useState(Boolean(refId));
  const tickets = useLoad((signal) => api.get('/tickets', null, { signal }), []);
  useEffect(() => { if (!open && refId) setParams({}, { replace: true }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (config?.features?.support_tickets_enabled === false) {
    return <Card><Empty icon="chat" title="Поддержка работает в Telegram" text="Напишите нам — ответим там."
      action={<Button href={links.support} target="_blank" rel="noopener noreferrer" iconRight="external">Открыть Telegram</Button>} /></Card>;
  }

  return <>
    <PageHead title="Поддержка" subtitle="Ответим здесь же — уведомление придёт в колокольчик и в бот."
      actions={<Button icon="plus" onClick={() => setOpen(true)}>Новое обращение</Button>} />
    <div className="grid grid-main support-layout">
      <Card title="Обращения" className="support-inbox" padded>
        <Loadable state={tickets}>{(data) => {
          const items = data?.items || [];
          if (!items.length) return <Empty icon="chat" title="Обращений нет" text="Если что-то не работает — напишите, разберёмся." action={<Button size="sm" onClick={() => setOpen(true)}>Написать</Button>} />;
          return <ul className="ticket-list stagger">
            {items.map((t) => <li key={t.id}><Link to={`/cabinet/support/${t.id}`} className="ticket-item">
              <span className={`ticket-icon tone-${ticketTone(t.status)}`}><Icon name="chat" size={18} /></span>
              <div className="cell-main">
                <strong>{t.subject || 'Обращение'}</strong>
                <span>{ticketStatusLabel[t.status] || t.status} · {relative(t.last_message_at || t.updated_at || t.created_at)}</span>
              </div>
              {t.unread_count > 0 ? <span className="unread">{t.unread_count}</span> : <Badge tone={ticketTone(t.status)}>{ticketStatusLabel[t.status] || t.status}</Badge>}
            </Link></li>)}
          </ul>;
        }}</Loadable>
      </Card>
      <div className="stack" style={{ gap: 18 }}>
        <Card title="Частые вопросы">
          <div className="faq-mini">
            {FAQ.map(([q, a]) => <Disclosure key={q} label={q}><p className="muted">{a}</p></Disclosure>)}
          </div>
        </Card>
        <Card>
          <div className="row-between">
            <div className="cell-main"><strong>Удобнее в Telegram?</strong><span className="muted">Пишите в бот поддержки</span></div>
            <Button size="sm" variant="secondary" href={links.support} target="_blank" rel="noopener noreferrer" iconRight="external">Открыть</Button>
          </div>
        </Card>
      </div>
    </div>
    <NewTicket open={open} onClose={() => setOpen(false)} refId={refId} />
  </>;
}

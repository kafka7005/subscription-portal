import { useState } from 'react';
import { api } from '../lib/api.js';
import { dateTime, remaining, subscriptionStatus } from '../lib/format.js';
import { useLoad } from '../lib/hooks.js';
import { useSiteSettings } from '../lib/siteSettings.js';
import { Button, KeyValue, Modal, Select, Spinner } from '../ui/index.jsx';

function deviceLabel(device) {
  return [device.device_model || device.platform || 'Устройство', device.os_version,
    device.user_agent || device.userAgent].filter(Boolean).join(' · ');
}

export default function ConnectionCheck({ clientId, canRenew, support, onDevices, onHelp, onClose }) {
  const site = useSiteSettings();
  const monitor = Boolean(site) && site.service_notice?.page_enabled !== false;
  const [deviceId, setDeviceId] = useState('');
  const [locationId, setLocationId] = useState(null);
  const state = useLoad(async signal => {
    const base = '/keys/' + encodeURIComponent(clientId);
    const get = path => api.get(path, null, { signal, cache: 'no-store' });
    const [details, connection, devices, locations] = await Promise.allSettled([
      get(base + '/details'), get(base + '/connection'),
      api.get(base + '/devices', { force_web: true }, { signal, cache: 'no-store' }),
      monitor ? get('/web/node-status') : null,
    ]);
    return { sub: details.value, conn: connection.value, devices: devices.value?.devices,
      nodes: locations.value?.nodes || [], time: dateTime(Date.now()) };
  }, [clientId, monitor]);
  const data = state.data;
  const d = data?.sub;
  const devices = Array.isArray(data?.devices) ? data.devices : [];
  const nodes = monitor ? data?.nodes || [] : [];
  const device = devices.find(item => item.hwid === deviceId);
  const automatic = nodes.filter(node => data?.conn?.server_name && node.name === data.conn.server_name);
  const nodeKey = node => String(node.uuid || node.name);
  const location = locationId !== null ? nodes.find(node => nodeKey(node) === locationId)
    : automatic.length === 1 ? automatic[0] : null;
  const used = Array.isArray(data?.devices) ? devices.length : data?.conn?.connected_devices;
  const limit = d?.device_limit;
  const expired = d?.expiry_time > 0 && remaining(d.expiry_time).expired;
  const full = limit > 0 && used != null && used >= limit;
  const trafficFull = d?.traffic_limit_gb > 0 && d?.used_traffic_gb >= d.traffic_limit_gb;
  const status = d?.is_frozen ? 'Заморожена' : d?.expiry_time > 0 ? subscriptionStatus(d).label : 'Нет данных';
  const lines = [
    ['Подписка', status], ['Действует до', d?.expiry_time > 0 ? dateTime(d.expiry_time) : 'Нет данных'],
    ['Занято мест', used == null ? 'Нет данных' : String(used) + (limit == null ? '' : limit > 0 ? ' из ' + limit : ' · без ограничения')],
    d?.traffic_limit_gb > 0 && ['Трафик', (d.used_traffic_gb ?? '—') + ' из ' + d.traffic_limit_gb + ' ГБ'],
    ['Сейчас в сети', data?.conn?.is_online == null ? 'Нет данных' : data.conn.is_online ? 'Да' : 'Нет'],
    data?.conn?.online_at && ['Последняя активность', dateTime(data.conn.online_at)],
    monitor && ['Локация', location ? location.name + ' · ' + (location.online === true ? 'доступна' : location.online === false ? 'недоступна' : 'нет данных') : 'Нет данных о выбранной локации'],
  ].filter(Boolean);
  const advice = d?.is_frozen ? 'Подписка заморожена. Обратитесь в поддержку.'
    : expired ? 'Срок подписки закончился.' : trafficFull ? 'Лимит трафика исчерпан.'
    : full && !device ? 'Все места заняты. Для нового устройства нужно освободить место.'
    : location?.online === false ? 'Локация недоступна по данным мониторинга. Выберите другую в приложении.'
    : 'Обновите подписку в приложении и попробуйте подключиться ещё раз.';
  function help() {
    onHelp({ category: 'connection', subject: 'Не работает VPN', body: [
      'Не удаётся подключиться.', 'Проверка от ' + data.time,
      ...lines.map(([label, value]) => label + ': ' + value),
      device && 'Устройство: ' + deviceLabel(device),
    ].filter(Boolean).join('\n') });
  }
  return <Modal open onClose={onClose} title="Не работает VPN">
    {!data || state.loading ? <Spinner /> : <div className="stack">
      {devices.length > 0 && <Select label="На каком устройстве возникла проблема?" value={device?.hwid || ''}
        onChange={event => setDeviceId(event.target.value)} options={[{ value: '', label: 'Новое или не выбрано' },
          ...devices.map(item => ({ value: item.hwid, label: deviceLabel(item) }))]} />}
      {nodes.length > 0 && <Select label="Локация в приложении" value={location ? nodeKey(location) : ''}
        onChange={event => setLocationId(event.target.value)} options={[{ value: '', label: 'Не выбрана' },
          ...nodes.map(node => ({ value: nodeKey(node), label: node.name }))]} />}
      <KeyValue items={lines} />
      <p role="status">{advice}</p>
      {expired && !d.is_frozen && canRenew && <Button to={'/cabinet/buy?renew=' + encodeURIComponent(clientId)}>Продлить подписку</Button>}
      {full && !device && <Button variant="secondary" onClick={onDevices}>Посмотреть устройства</Button>}
      {support && <Button icon="chat" onClick={help}>Написать с результатами проверки</Button>}
      <Button variant="ghost" size="sm" onClick={() => state.reload()}>Проверить ещё раз</Button>
    </div>}
  </Modal>;
}

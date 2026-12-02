import { useState } from 'react';
import { api } from '../lib/api.js';
import { useDocumentTitle, useLoad } from '../lib/hooks.js';
import { rub } from '../lib/format.js';
import { useSiteSettings } from '../lib/siteSettings.js';
import { TARIFF_GROUP, cleanName } from '../lib/tariffs.js';
import { Badge, Button, Card, Empty, Input, Loadable, Modal, PageHead, Select, Table, Tabs, Toggle, useConfirm, useToast } from '../ui/index.jsx';

const textOptions = (values) => values.map(value => ({ value, label: value }));
const names = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
const numberOrNull = value => value === '' ? null : Number(value);
const gb = value => value >= 2 ** 30 ? Math.floor(value / 2 ** 30) : value;
const extras = [
  { title: 'Устройства', options: 'device_options', step: 'device_step_rub', overrides: 'device_overrides', example: '1, 2, 5', stepLabel: 'Доплата за устройство, ₽', sample: '5:150' },
  { title: 'Трафик, ГБ', options: 'traffic_options_gb', step: 'traffic_step_rub', overrides: 'traffic_overrides', example: '10, 50, 100', stepLabel: 'Доплата за ГБ, ₽', sample: '100:200' },
];

function initialForm(t) {
  const form = {
    group_code: t.group_code ?? '', subgroup_title: t.subgroup_title ?? '', name: t.name ?? '',
    duration_days: t.duration_days ?? '', price_rub: t.price_rub ?? '', sort_order: t.sort_order ?? '',
    device_limit: t.device_limit ?? '', traffic_limit: gb(t.traffic_limit) ?? '', external_squad: t.external_squad ?? '',
    is_active: Boolean(t.is_active), vless: Boolean(t.vless), configurable: Boolean(t.configurable),
  };
  for (const { options, step, overrides } of extras) {
    form[options] = (t[options] || []).join(', ');
    form[step] = t[step] ?? '';
    form[overrides] = Object.entries(t[overrides] || {}).map(([n, price]) => n + ':' + price).join(', ');
  }
  return form;
}

function readOptions(raw, title) {
  if (!raw.trim()) return null;
  const tokens = raw.trim().split(/[,;\s]+/);
  if (!tokens.every(n => /^\d+$/.test(n) && Number.isSafeInteger(Number(n)))) {
    throw Error(title + ' — введите целые числа от нуля через запятую.');
  }
  return [...new Set(tokens.map(Number))];
}

function readOverrides(raw, title) {
  if (!raw.trim()) return null;
  const result = {};
  for (const pair of raw.split(/[,;\n]/)) {
    const m = pair.trim().match(/^(\d+)\s*:\s*(\d+)$/);
    if (!m || !Number.isSafeInteger(+m[1]) || !Number.isSafeInteger(+m[2]) || Object.hasOwn(result, Number(m[1]))) {
      throw Error(title + ' — для каждой опции укажите одну доплату, например 5:150.');
    }
    result[Number(m[1])] = Number(m[2]);
  }
  return result;
}

function payload(form, original, creating) {
  const data = {};
  const put = (key, convert) => {
    if (creating || String(form[key]) !== String(original[key])) data[key] = convert(form[key]);
  };
  for (const key of ['group_code', 'name']) {
    if (!form[key].trim()) throw Error(key === 'name' ? 'Введите название тарифа.' : 'Укажите группу тарифа.');
    put(key, value => value.trim());
  }
  for (const key of ['subgroup_title', 'external_squad']) put(key, value => value.trim() || null);
  for (const key of ['duration_days', 'price_rub', 'device_limit', 'traffic_limit', 'sort_order']) put(key, numberOrNull);
  for (const key of ['vless', 'configurable', 'is_active']) put(key, Boolean);
  if (form.configurable) {
    for (const { title, options, step, overrides } of extras) {
      put(options, value => readOptions(value, title));
      put(step, numberOrNull);
      put(overrides, value => readOverrides(value, title));
    }
  }
  return data;
}

function FolderField({ subgroup = false, values, value, onChange, startNew }) {
  const [adding, setAdding] = useState(startNew);
  const title = subgroup ? 'Подгруппа' : 'Группа';
  const options = values.map(v => ({ value: 'use:' + v, label: v }));
  return <div className="stack">
    <Select label={title} value={adding ? 'new' : 'use:' + value} options={[
      ...(subgroup || !value ? [{ value: 'use:', label: subgroup ? 'Без подгруппы' : 'Выберите группу' }] : []),
      ...options, { value: 'new', label: subgroup ? '+ Новая подгруппа' : '+ Новая группа' },
    ]} onChange={e => {
      const next = e.target.value;
      setAdding(next === 'new');
      onChange(next === 'new' ? '' : next.slice(4));
    }} hint={subgroup ? 'Раздел внутри выбранной группы.' : 'Код группы должен совпадать с группой серверов для выдачи подписок.'} />
    {adding && <Input label={subgroup ? 'Название новой подгруппы' : 'Код новой группы'} value={value}
      required pattern={'.*\\S.*'} onChange={e => onChange(e.target.value)} hint="Появится в каталоге после сохранения тарифа." />}
  </div>;
}

function Editor({ tariff, catalog, landingGroup, onClose, onSaved }) {
  const creating = tariff.id == null;
  const original = initialForm(tariff);
  const [form, setForm] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const confirm = useConfirm();
  const set = (key, value) => setForm(prev => ({ ...prev, [key]: value }));
  const bind = key => ({ value: form[key], onChange: e => set(key, e.target.value) });
  const groups = names([landingGroup, tariff.group_code, ...catalog.map(t => t.group_code)]);
  const subgroups = names(catalog.filter(t => t.group_code === form.group_code).map(t => t.subgroup_title));
  const save = async e => {
    e.preventDefault();
    if (busy) return;
    setError(''); setBusy(true);
    try {
      const data = payload(form, original, creating);
      if (creating) await api.post('/tariffs', data);
      else if (Object.keys(data).length) await api.patch('/tariffs/' + tariff.id, data);
      toast(creating ? 'Тариф создан' : 'Тариф сохранён');
      onSaved(form.group_code.trim(), form.subgroup_title.trim());
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!await confirm({ title: 'Удалить «' + tariff.name + '»?', text: 'Тариф будет удалён из каталога. Чтобы только остановить продажи, выключите доступность.', confirmText: 'Удалить тариф', danger: true })) return;
    setBusy(true); setError('');
    try {
      await api.del('/tariffs/' + tariff.id);
      toast('Тариф удалён'); onSaved(null, null);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Modal open onClose={() => { if (!busy) onClose(); }} title={creating ? 'Новый тариф' : 'Тариф #' + tariff.id} size="lg"
    footer={<>{!creating && <Button variant="danger" disabled={busy} onClick={remove}>Удалить</Button>}
      <Button variant="ghost" disabled={busy} onClick={onClose}>Отмена</Button>
      <Button type="submit" form="admin-tariff-form" busy={busy}>{creating ? 'Создать' : 'Сохранить'}</Button></>}>
    <form className="stack" id="admin-tariff-form" onSubmit={save}>
      <section><h3>Место в каталоге</h3><div className="form-grid">
        <FolderField values={groups} value={form.group_code} startNew={!form.group_code} onChange={v => setForm(f => ({ ...f, group_code: v, subgroup_title: '' }))} />
        <FolderField key={form.group_code} subgroup values={subgroups} value={form.subgroup_title} startNew={Boolean(tariff.newSubgroup)} onChange={v => set('subgroup_title', v)} />
        <Input label="Название тарифа" required className="span-2" {...bind('name')} />
        <Input label="Порядок показа" type="number" {...bind('sort_order')} hint="Меньшее число поднимает тариф выше." />
        <Select label="Для чего" value={form.vless ? 'router' : 'app'} options={[{ value: 'app', label: 'Приложение' }, { value: 'router', label: 'Роутер (VLESS)' }]} onChange={e => set('vless', e.target.value === 'router')} />
      </div></section>
      <section><h3>Стоимость и лимиты</h3><div className="form-grid">
        <Input label="Базовая цена, ₽" required type="number" min="0" {...bind('price_rub')} />
        <Input label="Срок, дней" required type="number" min="1" {...bind('duration_days')} />
        <Input label="Устройства в базовой цене" type="number" min="0" {...bind('device_limit')} hint="Пусто или 0 — без ограничения." />
        <Input label="Трафик в базовой цене, ГБ" type="number" min="0" {...bind('traffic_limit')} hint="Пусто или 0 — без ограничения." />
      </div></section>
      <section><h3>Варианты для покупателя</h3>
        <Toggle checked={form.configurable} onChange={v => set('configurable', v)} label="Разрешить выбор устройств и трафика" />
        {form.configurable && extras.map(({ title, options, step, overrides, example, stepLabel, sample }) => <fieldset key={options} className="form-grid">
          <legend>{title}</legend>
          <Input label="Доступные варианты" {...bind(options)} placeholder={example} hint={'Через запятую, например ' + example + '. 0 означает безлимит.'} />
          <Input label={stepLabel} type="number" min="0" {...bind(step)} hint="За каждую единицу сверх базового лимита." />
          <Input label="Особые доплаты, ₽" className="span-2" {...bind(overrides)} placeholder={sample} hint={'Формат «вариант:доплата». Например ' + sample + '. Сумма прибавляется к базовой цене.'} />
        </fieldset>)}
      </section>
      <section><h3>Выдача и продажа</h3><div className="stack">
        <Input label="Внешняя группа Remnawave (External Squad)" maxLength={64} {...bind('external_squad')} hint="Укажите идентификатор External Squad, если тариф использует отдельную группу в панели." />
        <Toggle checked={form.is_active} onChange={v => set('is_active', v)} label={form.is_active ? 'Доступен для продажи' : 'Скрыт от покупателей'} />
      </div></section>
    </form>
    {error && <p className="notice notice-warn" role="alert">{error}</p>}
  </Modal>;
}

function PublicPrice({ tariff, onClose }) {
  const [devices, setDevices] = useState('');
  const [traffic, setTraffic] = useState('');
  const price = useLoad(signal => api.get('/tariffs/config-price', {
    tariff_id: tariff.id, selected_device_limit: devices, selected_traffic_gb: traffic,
  }, { signal }), [tariff.id, devices, traffic]);
  const choices = values => [{ value: '', label: 'Базовый лимит' }, ...(values || []).map(n => ({ value: String(n), label: n === 0 ? 'Безлимит' : String(n) }))];
  return <Modal open onClose={onClose} title={cleanName(tariff.name)} footer={<Button onClick={onClose}>Закрыть</Button>}>
    <p>{tariff.group_code}{tariff.subgroup_title && ' / ' + tariff.subgroup_title} · {tariff.duration_days} дн.</p>
    <div className="form-grid">
      <Select label="Устройства" value={devices} options={choices(tariff.device_options)} onChange={e => setDevices(e.target.value)} />
      <Select label="Трафик, ГБ" value={traffic} options={choices(tariff.traffic_options_gb)} onChange={e => setTraffic(e.target.value)} />
    </div>
    <p aria-live="polite">{price.loading ? 'Считаем цену…' : price.error ? price.error.message : 'Цена за выбранные лимиты — ' + rub(price.data.price_rub)}</p>
    {tariff.cooldown_days > 0 && <p>Повторная покупка через {tariff.cooldown_days} дн.</p>}
    {!!tariff.addon_device_options?.length && <p>Устройства для докупки — {tariff.addon_device_options.join(', ')}</p>}
    {!!tariff.addon_traffic_options?.length && <p>Трафик для докупки, ГБ — {tariff.addon_traffic_options.join(', ')}</p>}
  </Modal>;
}

function Storefront({ catalog }) {
  const groups = useLoad(signal => api.get('/tariffs/groups', null, { signal }), []);
  const [group, setGroup] = useState('');
  const [type, setType] = useState('');
  const [ids, setIds] = useState('');
  const [queryIds, setQueryIds] = useState('');
  const [preview, setPreview] = useState(null);
  const plans = useLoad(signal => api.get('/tariffs/public', { group_code: group, filter_vless: type, tariff_ids: queryIds }, { signal }), [group, type, queryIds]);
  return <Card title="Тарифы в публичном каталоге">
    <p className="help-text">По умолчанию показаны активные тарифы групп с включёнными серверами. Откройте строку для расчёта цены покупателя.</p>
    <div className="form-grid">
      <Select label="Группа" value={group} disabled={Boolean(queryIds)} onChange={e => setGroup(e.target.value)} options={[{ value: '', label: 'Группы с выдачей' }, ...textOptions(names([...(groups.data || []).map(g => g.group_code), ...catalog.filter(t => t.is_active).map(t => t.group_code)]))]} />
      <Select label="Назначение" value={type} onChange={e => setType(e.target.value)} options={[{ value: '', label: 'Все тарифы' }, { value: 'app', label: 'Для приложения' }, { value: 'router', label: 'Для роутера' }]} />
    </div>
    <form className="toolbar" onSubmit={e => { e.preventDefault(); setQueryIds(ids.trim()); }}>
      <Input label="Номера тарифов" placeholder="12, 15" pattern={'\\s*[0-9]+(\\s*,\\s*[0-9]+)*\\s*'} value={ids} onChange={e => setIds(e.target.value)} hint="Поиск по номерам заменяет фильтр группы." />
      <Button type="submit" variant="ghost">Применить</Button>
    </form>
    <Loadable state={plans}>{rows => <Table rows={rows} rowKey={t => t.id} onRowClick={setPreview} columns={[
      { key: 'name', title: 'Тариф', render: t => '#' + t.id + ' · ' + cleanName(t.name) },
      { key: 'group_code', title: 'Группа' }, { key: 'subgroup_title', title: 'Подгруппа' },
      { key: 'price', title: 'Базовая цена', render: t => rub(t.price_rub) },
    ]} />}</Loadable>
    {preview && <PublicPrice tariff={preview} onClose={() => setPreview(null)} />}
  </Card>;
}

function Statistics({ catalog }) {
  const stats = useLoad(signal => api.get('/tariffs/stats', null, { signal }), []);
  return <Loadable state={stats}>{data => <>
    <Card title="Популярные тарифы"><p className="help-text">До десяти тарифов по числу действующих незамороженных подписок.</p>
      <Table rows={data.top} columns={[{ key: 'name', title: 'Тариф' }, { key: 'clients', title: 'Подписки' }]} />
    </Card>
    <Card title="Действующие подписки по тарифам">
      <Table rows={catalog} rowKey={t => t.id} columns={[
        { key: 'name', title: 'Тариф', render: t => '#' + t.id + ' · ' + cleanName(t.name) },
        { key: 'group_code', title: 'Группа' }, { key: 'subgroup_title', title: 'Подгруппа' },
        { key: 'clients', title: 'Подписки', render: t => data.tariff_clients[t.id] || 0 },
      ]} />
    </Card></>}</Loadable>;
}

function ExistingEditor({ id, ...props }) {
  const record = useLoad(signal => api.get('/tariffs/' + id, null, { signal }), [id]);
  if (!record.data) return <Modal open onClose={props.onClose} title={'Тариф #' + id}><Loadable state={record}>{() => null}</Loadable></Modal>;
  return <Editor tariff={record.data} {...props} />;
}

export default function Tariffs() {
  useDocumentTitle('Тарифы');
  const state = useLoad(signal => api.get('/tariffs', null, { signal }), []);
  const catalog = state.data || [];
  const landingGroup = useSiteSettings()?.landing_tariff_group || TARIFF_GROUP;
  const [tab, setTab] = useState('catalog');
  const [group, setGroup] = useState('');
  const [sub, setSub] = useState('all');
  const [editing, setEditing] = useState(null);
  const groups = names(catalog.map(t => t.group_code));
  const inGroup = catalog.filter(t => !group || t.group_code === group);
  const subs = names(inGroup.map(t => t.subgroup_title));
  const rows = inGroup.filter(t => sub === 'all' || (t.subgroup_title || '') === sub.slice(4))
    .sort((a, b) => (a.group_code || '').localeCompare(b.group_code || '') || (a.subgroup_title || '').localeCompare(b.subgroup_title || '') || (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity) || a.id - b.id);
  const editorProps = { catalog, landingGroup, onClose: () => setEditing(null), onSaved: (g, s) => {
    setEditing(null); setGroup(g || ''); setSub(s ? 'sub:' + s : 'all'); state.reload();
  } };
  const create = mode => setEditing({ group_code: mode === 'group' ? '' : group || landingGroup, subgroup_title: !group || mode === 'group' || mode === 'sub' || sub === 'all' ? '' : sub.slice(4), newSubgroup: mode === 'sub' });
  return <>
    <PageHead title="Тарифы" subtitle={'На лендинге показана группа «' + landingGroup + '». Её можно сменить в разделе «Сайт → Лендинг».'}
      actions={<Button onClick={() => { setTab('catalog'); create(); }} disabled={!state.data}>Создать тариф</Button>} />
    <Tabs value={tab} onChange={setTab} tabs={[{ value: 'catalog', label: 'Каталог' }, { value: 'public', label: 'Витрина и цены' }, { value: 'stats', label: 'Статистика' }]} />
    <Loadable state={state}>{() => <>
      {tab === 'catalog' && <Card title="Группы и подгруппы">
        <p className="help-text">Группа связывает тарифы с серверами. Подгруппа объединяет предложения внутри группы. Чтобы добавить группу или подгруппу, сохраните в ней первый тариф.</p>
        <div className="form-grid">
          <Select label="Группа тарифов" value={group} onChange={e => { setGroup(e.target.value); setSub('all'); }} options={[{ value: '', label: 'Все группы' }, ...textOptions(groups)]} />
          <Select label="Подгруппа тарифов" value={sub} onChange={e => setSub(e.target.value)} options={[{ value: 'all', label: 'Все подгруппы' }, { value: 'sub:', label: 'Без подгруппы' }, ...subs.map(s => ({ value: 'sub:' + s, label: s }))]} />
        </div>
        <div className="toolbar"><Button variant="ghost" onClick={() => create('group')}>Новая группа</Button>
          <Button variant="ghost" onClick={() => create('sub')}>Новая подгруппа</Button>
          <Button variant="ghost" to="/admin/servers">Посмотреть группы серверов</Button></div>
        <Table rows={rows} rowKey={t => t.id} onRowClick={setEditing} empty={<Empty title="Здесь пока нет тарифов" text="Создайте первый тариф или выберите другую группу." />} columns={[
          { key: 'name', title: 'Тариф', className: 'cell-primary', render: t => <div className="cell-main"><strong>{cleanName(t.name)}</strong><span>#{t.id} · {t.vless ? 'Роутер' : 'Приложение'}</span></div> },
          { key: 'group_code', title: 'Группа' }, { key: 'subgroup_title', title: 'Подгруппа', render: t => t.subgroup_title || 'Без подгруппы' },
          { key: 'days', title: 'Срок', render: t => t.duration_days + ' дн.' },
          { key: 'price', title: 'Цена', render: t => rub(t.price_rub) },
          { key: 'devices', title: 'Устройства', render: t => t.configurable && t.device_options?.length ? t.device_options.join(', ') : t.device_limit || '∞' },
          { key: 'active', title: 'Продажа', render: t => <Badge tone={t.is_active ? 'ok' : 'muted'}>{t.is_active ? 'Продаётся' : 'Скрыт'}</Badge> },
        ]} />
      </Card>}
      {tab === 'public' && <Storefront catalog={catalog} />}
      {tab === 'stats' && <Statistics catalog={catalog} />}
    </>}</Loadable>
    {editing && (editing.id != null ? <ExistingEditor id={editing.id} {...editorProps} /> : <Editor tariff={editing} {...editorProps} />)}
  </>;
}

import { Button, Card, Input, Select, Toggle } from '../ui/index.jsx';
import { WinterScene, winterEndsOn } from '../ui/Winter.jsx';

export default function WinterSettings({ winter, saved, onChange, onSave, busy }) {
  const expired = Date.now() >= winterEndsOn(saved.endsOn);
  const published = saved.enabled && !expired;
  const dirty = Object.keys(winter).some(key => winter[key] !== saved[key]);
  return <div className="winter-settings">
    <Card>
      <form className="winter-form" onSubmit={event => {
        event.preventDefault();
        if (dirty && !busy) onSave();
      }}>
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Зимнее оформление</strong><span>После сохранения эффекты увидят посетители сайта.</span></div>
          <Toggle label="Включить зимнее оформление" checked={winter.enabled} disabled={busy} onChange={enabled => onChange({ enabled })} />
        </div>
        <Select label="Снег на лендинге" value={winter.snow ? winter.density : 'off'} disabled={busy}
          options={[
            { value: 'off', label: 'Без снега' },
            { value: 'light', label: 'Редкий снег' },
            { value: 'normal', label: 'Спокойный снегопад' },
            { value: 'dense', label: 'Густой снегопад' },
          ]} onChange={event => {
            const density = event.target.value;
            onChange(density === 'off' ? { snow: false } : { snow: true, density });
          }} />
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Мандарины</strong><span>В углу лендинга и рядом с заголовком кабинета.</span></div>
          <Toggle label="Показывать мандарины" checked={winter.citrus} disabled={busy} onChange={citrus => onChange({ citrus })} />
        </div>
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Хвоя</strong><span>Веточка отдельно или в паре с мандаринами.</span></div>
          <Toggle label="Показывать хвою" checked={winter.pine} disabled={busy} onChange={pine => onChange({ pine })} />
        </div>
        <Input label="Последний день показа" hint="Включительно, по Москве. Пустое поле оставляет оформление до ручного отключения."
          type="date" max="2099-12-31" value={winter.endsOn} disabled={busy} onChange={e => onChange({ endsOn: e.target.value })} />
        <div className="winter-publish">
          <span className="muted" role="status">{dirty ? 'Есть несохранённые изменения' : published ? 'Оформление опубликовано' : saved.enabled && expired ? 'Период показа закончился' : 'Оформление выключено'}</span>
          <Button type="submit" disabled={!dirty || busy} busy={busy}>Сохранить</Button>
        </div>
      </form>
    </Card>
    <aside className="winter-preview" aria-label="Предпросмотр зимнего оформления">
      <h2>Предпросмотр эффектов</h2>
      <WinterScene winter={winter}>
        <div className="winter-preview-scene" aria-hidden="true" />
      </WinterScene>
    </aside>
  </div>;
}

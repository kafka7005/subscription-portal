import { Button, Card, Input, Toggle } from '../ui/index.jsx';
import { WinterGreeting, WinterScene, winterEndsOn } from '../ui/Winter.jsx';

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
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Снег</strong><span>Поверх первого экрана лендинга.</span></div>
          <Toggle label="Показывать снег" checked={winter.snow} disabled={busy} onChange={snow => onChange({ snow })} />
        </div>
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Морозный свет</strong><span>Холодные блики по краям первого экрана.</span></div>
          <Toggle label="Показывать морозный свет" checked={winter.frost} disabled={busy} onChange={frost => onChange({ frost })} />
        </div>
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Праздничный фон</strong><span>Мишура, хвоя и мандарины на лендинге и главной кабинета.</span></div>
          <Toggle label="Показывать праздничный фон" checked={winter.backdrop} disabled={busy} onChange={backdrop => onChange({ backdrop })} />
        </div>
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Новогодняя шапка</strong><span>На значке основной подписки.</span></div>
          <Toggle label="Украшать значок подписки" checked={winter.decorations} disabled={busy} onChange={decorations => onChange({ decorations })} />
        </div>
        <div className="winter-setting-row">
          <div className="cell-main"><strong>Поздравление</strong><span>На лендинге и главной кабинета.</span></div>
          <Toggle label="Показывать поздравление" checked={winter.greeting} disabled={busy} onChange={greeting => onChange({ greeting })} />
        </div>
        {winter.greeting && <div className="stack">
          <Input label="Русский текст" placeholder="Использовать поздравление по умолчанию" maxLength={160} value={winter.text} disabled={busy} onChange={e => onChange({ text: e.target.value })} />
          <Input label="Английский текст" placeholder="Использовать поздравление по умолчанию" maxLength={160} value={winter.textEn} disabled={busy} onChange={e => onChange({ textEn: e.target.value })} />
        </div>}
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
      <WinterScene snow={winter.snow} frost={winter.frost} backdrop={winter.backdrop}>
        <div className="winter-preview-scene" aria-hidden="true" />
      </WinterScene>
      {winter.decorations && <div className="winter-preview-pass">
        <strong>Основная подписка</strong>
        <span className="winter-pass-mark" data-hat="true"><span className="winter-preview-mark" aria-hidden="true" /><span className="winter-hat" aria-hidden="true" /></span>
      </div>}
      <WinterGreeting winter={winter} />
    </aside>
  </div>;
}

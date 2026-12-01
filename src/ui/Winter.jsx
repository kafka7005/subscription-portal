import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { useSiteSettings } from '../lib/siteSettings.js';
import './winter.css';

export function winterEndsOn(date) {
  return date ? Date.parse(date + 'T00:00:00+03:00') + 86400000 : Infinity;
}

export function useWinter() {
  const winter = useSiteSettings()?.winter;
  const [now, setNow] = useState(Date.now);
  const end = winterEndsOn(winter?.endsOn);
  useEffect(() => {
    let timer;
    function update() {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      if (Number.isFinite(end) && end > time) timer = setTimeout(update, Math.min(end - time, 2147483647));
    }
    update();
    window.addEventListener('pageshow', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [end]);

  return winter?.enabled && now < end ? winter : null;
}

const flakes = Array.from({ length: 22 }, (_, index) => {
  const duration = 11 + (index * 7) % 12;
  return {
    '--snow-x': ((index * 47 + 3) % 98) + '%',
    '--snow-size': (index % 7 === 0 ? 5 : 2 + index % 3) + 'px',
    '--snow-time': duration + 's',
    '--snow-phase': -((index * 29 % 100) / 100) * duration + 's',
    '--snow-drift': (index % 2 ? 1 : -1) * (22 + index % 5 * 9) + 'px',
  };
});

export function WinterScene({ snow, frost, backdrop, locale = 'ru', children }) {
  const layer = useRef(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const element = layer.current;
    if (!element || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      element.dataset.offscreen = String(!entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [snow]);
  const active = Boolean(snow || frost || backdrop);
  const en = locale === 'en';
  return <div className="winter-scene" data-active={active}>
    {children}
    {backdrop && <div className="winter-backdrop" aria-hidden="true" />}
    {frost && <div className="winter-frost" aria-hidden="true" />}
    {snow && <>
      <div className="winter-snow" ref={layer} data-paused={paused} aria-hidden="true">
        {flakes.map((style, index) => <span key={index} style={style} />)}
      </div>
      <button type="button" className="winter-snow-control" onClick={() => setPaused(!paused)}>
        {paused ? (en ? 'Resume snow' : 'Возобновить снег') : (en ? 'Pause snow' : 'Остановить снег')}
      </button>
    </>}
  </div>;
}

export function WinterGreeting({ winter, locale = 'ru' }) {
  if (!winter?.greeting) return null;
  const en = locale === 'en';
  const text = en ? winter.textEn.trim() || 'Happy holidays! Stay close, wherever winter takes you.'
    : winter.text.trim() || 'С тёплыми праздниками! Оставайтесь на связи, где бы вы ни были.';
  return <div className="winter-greeting">
    <span aria-hidden="true"><Icon name="gift" size={18} /></span>
    <p>{text}</p>
  </div>;
}

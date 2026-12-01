import { useEffect, useRef, useState } from 'react';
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

// Fixed phases keep the snowfall continuous when settings or hero content update.
const flakes = Array.from({ length: 64 }, (_, index) => {
  const depth = index % 4;
  const duration = 22 - depth * 3 + (index * 19 % 7);
  const drift = 14 + (index * 13 % 34);
  return {
    '--x': ((index * 61.8 + 1.7) % 100).toFixed(2) + '%',
    '--size': (1.4 + depth * 0.85 + index % 3 * 0.3) + 'px',
    '--alpha': 0.34 + depth * 0.15,
    '--fall': duration + 's',
    '--phase': -duration * ((index * 43 + 17) % 101) / 101 + 's',
    '--sway': (index % 3 ? drift : -drift) + 'px',
    '--breeze': (5 + index % 5) + 's',
  };
});

const counts = { light: 23, normal: 41, dense: 64 };

function Citrus({ transform }) {
  return <g transform={transform}>
    <path fill="var(--peel)" d="M1-13c11-4 23 3 23 16 0 11-9 20-23 19-14 0-23-8-23-19 0-12 10-19 23-16Z" />
    <path fill="var(--rind)" d="M19-4c7 12-3 27-19 26-9 0-16-3-19-9 11 8 31 7 38-17Z" />
    <path fill="var(--leaf)" d="M0-12c-3-9 3-16 13-16-1 9-5 14-13 16Z" />
    <path d="m-4-12 5 1 4-2" fill="none" stroke="var(--twig)" strokeWidth="1.6" strokeLinecap="round" />
    <g fill="var(--rind)"><circle cx="-11" cy="3" r="1.2"/><circle cx="-6" cy="7" r=".9"/><circle cx="-12" cy="9" r=".8"/></g>
  </g>;
}

function Sprig({ transform }) {
  return <g transform={transform} fill="none" strokeLinecap="round">
    <path d="M0 0Q28-1 78-14" stroke="var(--twig)" strokeWidth="2" />
    <path d="M5-1Q13-12 24-19M15-2Q25-15 38-23M27-4Q40-18 50-23M39-6Q51-18 63-24M51-9Q65-19 77-22M63-12l18-7"
      stroke="var(--leaf)" strokeWidth="3" />
    <path d="M9-1Q21 8 33 10M20-3Q37 6 46 7M33-5Q47 2 58 2M45-7Q60-2 69-3M58-10l20 2"
      stroke="var(--needle)" strokeWidth="2.7" />
  </g>;
}

export function WinterBotanicals({ winter }) {
  if (!winter?.citrus && !winter?.pine) return null;
  return <svg className="winter-botanicals" viewBox={winter.pine ? '0 0 180 85' : '0 0 90 85'} aria-hidden="true" focusable="false">
    {winter.pine && <g>
      <Sprig transform="translate(68 65) rotate(-17) scale(1.38)" />
      <Sprig transform="translate(71 63) rotate(-54) scale(.8)" />
      <Sprig transform="translate(102 49) rotate(19) scale(.83)" />
    </g>}
    {winter.citrus && <g>
      <Citrus transform="translate(58 36) rotate(19) scale(.8)" />
      <Citrus transform="translate(32 54) rotate(-14) scale(1.12)" />
    </g>}
  </svg>;
}

export function WinterScene({ winter, locale = 'ru', children }) {
  const layer = useRef(null);
  const snow = winter?.snow === true;
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    let visible = true;
    const sync = () => { element.dataset.idle = String(!visible || document.hidden); };
    const observer = typeof IntersectionObserver === 'function' && new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    sync();
    if (observer) observer.observe(element);
    document.addEventListener('visibilitychange', sync);
    return () => {
      if (observer) observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [snow]);
  const label = locale === 'en'
    ? (paused ? 'Resume snow' : 'Pause snow')
    : (paused ? 'Возобновить снег' : 'Остановить снег');
  return <div className="winter-scene" data-active={Boolean(snow || winter?.pine || winter?.citrus)}>
    {children}
    <WinterBotanicals winter={winter} />
    {snow && <>
      <div className="winter-snow" ref={layer} data-paused={paused} aria-hidden="true">
        {flakes.slice(0, counts[winter.density] ?? counts.normal).map((style, index) =>
          <span className="winter-flake" key={index} style={style}><i className={index % 13 === 7 ? 'winter-crystal' : undefined} /></span>)}
      </div>
      <button type="button" className="winter-snow-control" aria-label={label} title={label} onClick={() => setPaused(value => !value)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">{paused
          ? <path d="m5 3 8 5-8 5Z" fill="currentColor" />
          : <path d="M5.5 3.5v9m5-9v9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}</svg>
      </button>
    </>}
  </div>;
}

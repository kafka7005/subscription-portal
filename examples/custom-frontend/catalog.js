const list = document.querySelector('#tariffs');
const statusMessage = document.querySelector('#status');
const retry = document.querySelector('#retry');
const currency = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function tariffRow(tariff) {
  const row = document.createElement('li');
  const name = document.createElement('strong');
  const price = document.createElement('span');
  name.textContent = tariff.name;
  price.textContent = (tariff.configurable ? 'от ' : '') + currency.format(tariff.price_rub);
  row.append(name, price);
  return row;
}

async function loadTariffs() {
  retry.hidden = true;
  statusMessage.textContent = 'Загружаем тарифы…';
  try {
    const response = await fetch('/api/tariffs/public', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('Catalog request failed');
    const catalog = await response.json();
    if (!Array.isArray(catalog)) throw new Error('Invalid catalog');

    const tariffs = catalog
      .filter(tariff => tariff?.group_code === list.dataset.tariffGroup && tariff.name
        && Number.isFinite(Number(tariff.price_rub)) && tariff.price_rub > 0)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.duration_days - b.duration_days);
    list.replaceChildren(...tariffs.map(tariffRow));
    statusMessage.textContent = tariffs.length ? '' : 'Пока нет доступных тарифов.';
  } catch {
    statusMessage.textContent = 'Не удалось загрузить тарифы.';
    retry.hidden = false;
  }
}

retry.addEventListener('click', loadTariffs);
loadTariffs();

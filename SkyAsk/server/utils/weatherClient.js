/**
 * 天气代理客户端（Open-Meteo，免费、无需 API Key）。
 *
 * ⚠️ 连通性说明：本机（Windows 开发机）实测可直连 api.open-meteo.com；
 *    生产（阿里云 ECS）未验证，因此这里一切外呼必须带超时 + 调用方做失败降级
 *    （天气是锦上添花，宁可没有，不可挂住请求或弹错）。
 *
 * WMO weather_code → 四态分类（对齐 CloudIP 的 sun/cloudy/rain/thunder 形象）+ 中文文案。
 */
const WEATHER_TIMEOUT_MS = 5000;

/** WMO code → { category, text } */
function mapWeatherCode(code) {
  const c = Number(code);
  if (c === 0) return { category: 'sun', text: '晴' };
  if (c === 1) return { category: 'sun', text: '晴间多云' };
  if (c === 2) return { category: 'cloudy', text: '多云' };
  if (c === 3) return { category: 'cloudy', text: '阴' };
  if (c === 45 || c === 48) return { category: 'cloudy', text: '雾' };
  if (c >= 51 && c <= 57) return { category: 'rain', text: '毛毛雨' };
  if (c === 66 || c === 67) return { category: 'rain', text: '冻雨' };
  if ((c >= 61 && c <= 65)) return { category: 'rain', text: '雨' };
  if (c >= 71 && c <= 77) return { category: 'rain', text: '雪' };
  if (c >= 80 && c <= 82) return { category: 'rain', text: '阵雨' };
  if (c === 95) return { category: 'thunder', text: '雷阵雨' };
  if (c === 96 || c === 99) return { category: 'thunder', text: '雷暴' };
  return { category: 'cloudy', text: '多云' }; // 未知码兜底
}

/** 当前天气；失败抛错（调用方降级）。返回 { temp, code, category, text } */
async function fetchCurrentWeather(lat, lon) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}` +
    `&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code&timezone=Asia%2FShanghai`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) });
  if (!resp.ok) throw new Error(`open-meteo HTTP ${resp.status}`);
  const data = await resp.json();
  const code = data?.current?.weather_code;
  const temp = data?.current?.temperature_2m;
  if (code == null || temp == null) throw new Error('open-meteo 响应缺字段');
  const { category, text } = mapWeatherCode(code);
  return { temp: Math.round(Number(temp)), code: Number(code), category, text };
}

/** 城市搜索（中文）；返回 [{ name, region, lat, lon }]，失败抛错 */
async function searchCity(q) {
  const url =
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}` +
    `&count=8&language=zh`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) });
  if (!resp.ok) throw new Error(`open-meteo geocoding HTTP ${resp.status}`);
  const data = await resp.json();
  return (data?.results || [])
    // 只保留城市/镇级别，滤掉机场/山峰等 POI（PPL* 是人口聚居地）
    .filter((r) => !r.feature_code || /^PPL/.test(r.feature_code))
    .map((r) => ({
      name: r.name,
      region: [r.admin1, r.country].filter(Boolean).join(' · '),
      lat: r.latitude,
      lon: r.longitude,
    }));
}

module.exports = { fetchCurrentWeather, searchCity, mapWeatherCode, WEATHER_TIMEOUT_MS };

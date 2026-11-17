import { useCallback, useEffect, useRef, useState } from 'react';
import { weatherService } from '@/lib/services';
import type { WeatherData } from '@/lib/types';
import type { RegionNode } from '@/lib/chinaRegions';
import WheelPicker from '@/components/WheelPicker';

/**
 * 真实天气胶囊（2026-10；城市选择已重做为「省→市→区」滚轮三级联动）。
 *
 * 为什么不再用关键字搜索：Open-Meteo geocoding 按名字搜会返回多个同名异地结果
 * （如"杭州"能搜出四川与浙江两个），选择语义含糊。现改为结构化行政区划数据
 * （src/lib/chinaRegions.ts，仅在打开选择器时动态加载），省/市/区逐级明确。
 *
 * 定位策略：城市滚轮为主路径（首屏零等待，localStorage 记忆）；
 * 「使用当前位置」在安全上下文（https/localhost）可用；一切失败静默降级。
 */

const CITY_KEY = 'sky_weather_city';
const DEFAULT_CITY: CityPref = { lat: 39.9, lon: 116.4, name: '北京' };

interface CityPref {
  lat: number;
  lon: number;
  name: string;
}

function loadCity(): CityPref {
  try {
    const raw = localStorage.getItem(CITY_KEY);
    if (raw) {
      const v = JSON.parse(raw);
      if (typeof v?.lat === 'number' && typeof v?.lon === 'number' && v?.name) return v;
    }
  } catch { /* ignore */ }
  return DEFAULT_CITY;
}

function loadRegionTree(): Promise<readonly RegionNode[]> {
  return import('@/lib/chinaRegions').then((m) => m.CHINA_REGIONS);
}

/** 取节点的下级（元组第 4 位，可能缺省） */
function childrenOf(n: RegionNode | undefined): readonly RegionNode[] {
  if (!n) return [];
  const rest = (n as unknown as readonly [string, number, number, children?: readonly RegionNode[]])[3];
  return rest ?? [];
}

/** 四态天气图标（内联 SVG，与首页既有图标语言一致） */
function WeatherGlyph({ category }: { category: WeatherData['category'] }) {
  if (category === 'rain') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className="w-[18px] h-[18px] shrink-0">
        <path d="M7 14a4 4 0 0 1 .5-7.9A5 5 0 0 1 17 7a3.5 3.5 0 0 1 .5 7" stroke="#87CEEB" strokeWidth="2" strokeLinejoin="round" />
        <path d="M8 18l-1 2M12 18l-1 2M16 18l-1 2" stroke="#5BB8E0" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (category === 'thunder') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className="w-[18px] h-[18px] shrink-0">
        <path d="M12 4l-5 9h4l-2 7 8-11h-4l3-5z" fill="#FFD966" stroke="#FFB300" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  if (category === 'cloudy') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className="w-[18px] h-[18px] shrink-0">
        <circle cx="9" cy="10" r="3.4" fill="#DCE7F1" />
        <circle cx="14.5" cy="9" r="3.9" fill="#DCE7F1" />
        <circle cx="18" cy="11.5" r="2.9" fill="#DCE7F1" />
        <rect x="5.5" y="10" width="15" height="5.5" rx="2.75" fill="#DCE7F1" />
        <rect x="7" y="13" width="12" height="2.2" rx="1.1" fill="#C9D8E6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className="w-[18px] h-[18px] shrink-0">
      <circle cx="12" cy="12" r="4.5" fill="#FFD966" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" stroke="#FFB300" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

interface Props {
  /** 天气数据变化回调（null = 暂无数据/外呼失败） */
  onWeather?: (w: WeatherData | null) => void;
}

export default function WeatherChip({ onWeather }: Props) {
  const [city, setCity] = useState<CityPref>(loadCity);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const onWeatherRef = useRef(onWeather);
  onWeatherRef.current = onWeather;

  // 滚轮状态
  const [regions, setRegions] = useState<readonly RegionNode[] | null>(null);
  const [pIdx, setPIdx] = useState(0);
  const [cIdx, setCIdx] = useState(0);
  const [aIdx, setAIdx] = useState(0);

  const fetchWeather = useCallback(async (c: CityPref) => {
    try {
      const w = await weatherService.current(c.lat, c.lon);
      setWeather(w);
      onWeatherRef.current?.(w);
    } catch {
      setWeather(null);
      onWeatherRef.current?.(null);
    }
  }, []);

  useEffect(() => { void fetchWeather(city); }, [city, fetchWeather]);

  const provinces = regions ?? [];
  const cities = childrenOf(provinces[pIdx]);
  const cityNode = cities[cIdx];
  const areas = childrenOf(cityNode);

  /** 打开弹层：懒加载行政区划数据，并按已存城市定位滚轮 */
  const openSheet = async () => {
    setSheetOpen(true);
    let tree = regions;
    if (!tree) {
      try {
        tree = await loadRegionTree();
        setRegions(tree);
      } catch {
        return; // 数据加载失败：保持关闭态（弹层已开则空态，用户可取消）
      }
    }
    // 按城市名匹配定位（记忆的城市通常在市级/区县级）
    for (let p = 0; p < tree.length; p += 1) {
      const cs = childrenOf(tree[p]);
      for (let c = 0; c < cs.length; c += 1) {
        const as = childrenOf(cs[c]);
        const a = as.findIndex((x) => x[0] === city.name);
        if (cs[c][0] === city.name || a >= 0) {
          setPIdx(p);
          setCIdx(c);
          setAIdx(a >= 0 ? a : 0);
          return;
        }
      }
    }
    setPIdx(0); setCIdx(0); setAIdx(0);
  };

  const pickCity = (c: CityPref) => {
    try { localStorage.setItem(CITY_KEY, JSON.stringify(c)); } catch { /* ignore */ }
    setCity(c);
    setSheetOpen(false);
  };

  /** 确定：以选项树最深一层的坐标为准（区县 → 市） */
  const confirmSelection = () => {
    if (!cityNode) return;
    const areaNode = areas[aIdx];
    pickCity({
      lat: areaNode ? areaNode[1] : cityNode[1],
      lon: areaNode ? areaNode[2] : cityNode[2],
      name: cityNode[0],
    });
  };

  /** 浏览器定位（仅安全上下文可用）；失败静默留在选择器里 */
  const useCurrentLocation = () => {
    if (!window.isSecureContext || !('geolocation' in navigator)) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        pickCity({
          lat: Number(pos.coords.latitude.toFixed(2)),
          lon: Number(pos.coords.longitude.toFixed(2)),
          name: '当前位置',
        });
      },
      () => setLocating(false),
      { timeout: 8000, maximumAge: 600000, enableHighAccuracy: false }
    );
  };

  const geoAvailable = typeof window !== 'undefined' && window.isSecureContext && 'geolocation' in navigator;

  return (
    <>
      <button
        onClick={openSheet}
        className="flex items-center gap-1 bg-white rounded-full pl-2.5 pr-3 py-1.5 text-[12px] font-semibold text-ink shadow-sm border border-line active:scale-95 transition-transform shrink-0"
        title={`${city.name} · 点击切换城市`}
      >
        {weather ? (
          <>
            <WeatherGlyph category={weather.category} />
            <span className="tabular-nums">{weather.temp}°</span>
            <span className="text-ink/50 max-w-[64px] truncate">{city.name !== '当前位置' ? city.name : weather.text}</span>
          </>
        ) : (
          <>
            <WeatherGlyph category="cloudy" />
            <span className="text-ink/50 max-w-[72px] truncate">{city.name}</span>
          </>
        )}
      </button>

      {sheetOpen && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40" onClick={() => setSheetOpen(false)}>
          <div
            className="w-full max-w-md bg-white rounded-t-3xl p-5 pb-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[16px] font-bold text-ink">选择城市</h3>
              <span className="text-[12px] text-ink/40">
                当前：{city.name}{weather ? ` · ${weather.text} ${weather.temp}°` : ''}
              </span>
            </div>

            {geoAvailable && (
              <button
                onClick={useCurrentLocation}
                disabled={locating}
                className="w-full h-10 mb-3 rounded-xl bg-primary-50 text-primary-600 text-sm font-semibold active:scale-[0.99] transition-transform disabled:opacity-60"
              >
                {locating ? '定位中…' : '📍 使用当前位置'}
              </button>
            )}

            {/* 省 / 市 / 区 滚轮三级联动 */}
            {regions ? (
              <>
                <WheelPicker
                  columns={[
                    {
                      items: provinces.map((p) => p[0]),
                      index: pIdx,
                      onChange: (i) => { setPIdx(i); setCIdx(0); setAIdx(0); },
                    },
                    {
                      items: cities.map((c) => c[0]),
                      index: cIdx,
                      onChange: (i) => { setCIdx(i); setAIdx(0); },
                    },
                    {
                      items: areas.length ? areas.map((a) => a[0]) : cityNode ? [cityNode[0]] : [],
                      index: aIdx,
                      onChange: setAIdx,
                    },
                  ]}
                />
                <div className="flex gap-3 mt-4">
                  <button
                    onClick={() => setSheetOpen(false)}
                    className="w-28 h-11 rounded-2xl border border-line text-sm text-ink/60 active:scale-[0.99] transition-transform"
                  >
                    取消
                  </button>
                  <button
                    onClick={confirmSelection}
                    className="flex-1 h-11 rounded-2xl bg-primary-500 text-white text-sm font-bold active:scale-[0.99] transition-transform"
                  >
                    确定
                  </button>
                </div>
              </>
            ) : (
              <div className="h-[200px] flex items-center justify-center text-[13px] text-ink/40">
                城市数据加载中…
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

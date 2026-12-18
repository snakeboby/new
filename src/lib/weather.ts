/** Погода через бесплатный open-meteo.com (без ключей и регистрации) */
import * as db from '../db/indexeddb'

export interface WeatherPlace {
  name: string
  lat: number
  lon: number
}

export interface WeatherNow {
  temp: number
  code: number
  wind: number
  isDay: boolean
}

export interface WeatherDay {
  date: string
  code: number
  tmax: number
  tmin: number
  precip: number
}

export interface WeatherData {
  place: WeatherPlace
  now: WeatherNow
  days: WeatherDay[]
  fetchedAt: number
}

const CACHE_TTL_MS = 30 * 60_000

export async function loadWeatherPlace(): Promise<WeatherPlace | null> {
  return db.metaGet<WeatherPlace | null>('weatherPlace', null)
}

export async function saveWeatherPlace(place: WeatherPlace | null): Promise<void> {
  await db.metaSet('weatherPlace', place)
  await db.metaSet('weatherCache', null)
}

export async function searchPlaces(query: string): Promise<WeatherPlace[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=ru&format=json`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Не удалось найти город')
  const json = (await res.json()) as {
    results?: Array<{ name: string; latitude: number; longitude: number; country?: string; admin1?: string }>
  }
  return (json.results ?? []).map((r) => ({
    name: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
  }))
}

export async function fetchWeather(place: WeatherPlace): Promise<WeatherData> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    `&current=temperature_2m,weather_code,wind_speed_10m,is_day` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=14`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Сервис погоды недоступен')
  const json = (await res.json()) as {
    current?: { temperature_2m: number; weather_code: number; wind_speed_10m: number; is_day: number }
    daily?: {
      time: string[]
      weather_code: number[]
      temperature_2m_max: number[]
      temperature_2m_min: number[]
      precipitation_probability_max: Array<number | null>
    }
  }
  const days: WeatherDay[] = (json.daily?.time ?? []).map((date, i) => ({
    date,
    code: json.daily?.weather_code?.[i] ?? 0,
    tmax: json.daily?.temperature_2m_max?.[i] ?? 0,
    tmin: json.daily?.temperature_2m_min?.[i] ?? 0,
    precip: json.daily?.precipitation_probability_max?.[i] ?? 0,
  }))
  const data: WeatherData = {
    place,
    now: {
      temp: json.current?.temperature_2m ?? 0,
      code: json.current?.weather_code ?? 0,
      wind: json.current?.wind_speed_10m ?? 0,
      isDay: Boolean(json.current?.is_day ?? 1),
    },
    days,
    fetchedAt: Date.now(),
  }
  await db.metaSet('weatherCache', data)
  return data
}

/** Кэшированная погода: обновляется не чаще раза в 30 минут */
export async function getWeather(force = false): Promise<WeatherData | null> {
  const place = await loadWeatherPlace()
  if (!place) return null
  const cached = await db.metaGet<WeatherData | null>('weatherCache', null)
  if (!force && cached && cached.place.lat === place.lat && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached
  }
  try {
    return await fetchWeather(place)
  } catch {
    return cached ?? null
  }
}

/** Описание кода WMO: текст + имя SVG-иконки */
export function weatherInfo(code: number): { label: string; icon: string } {
  if (code === 0) return { label: 'Ясно', icon: 'sun' }
  if (code === 1) return { label: 'Почти ясно', icon: 'sun' }
  if (code === 2) return { label: 'Переменная облачность', icon: 'cloud-sun' }
  if (code === 3) return { label: 'Пасмурно', icon: 'cloud' }
  if (code === 45 || code === 48) return { label: 'Туман', icon: 'cloud-fog' }
  if (code >= 51 && code <= 57) return { label: 'Морось', icon: 'cloud-rain' }
  if (code >= 61 && code <= 67) return { label: 'Дождь', icon: 'cloud-rain' }
  if (code >= 71 && code <= 77) return { label: 'Снег', icon: 'cloud-snow' }
  if (code >= 80 && code <= 82) return { label: 'Ливень', icon: 'cloud-rain' }
  if (code === 85 || code === 86) return { label: 'Снегопад', icon: 'cloud-snow' }
  if (code >= 95) return { label: 'Гроза', icon: 'cloud-lightning' }
  return { label: 'Облачно', icon: 'cloud' }
}

/** Короткий прогноз-подсказка: «Возьмите зонт» */
export function weatherTip(day: WeatherDay | undefined): string | null {
  if (!day) return null
  if (day.code >= 51) return 'Возьмите зонт'
  if (day.tmax >= 28) return 'Очень жарко — пейте воду'
  if (day.tmax <= 0) return 'Мороз — одевайтесь теплее'
  return null
}

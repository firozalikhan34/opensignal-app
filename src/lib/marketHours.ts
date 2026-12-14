export type MarketSessionPhase = 'LIVE' | 'POST_CLOSE' | 'PRE_OPEN' | 'WEEKEND';

export interface MarketSessionStatus {
  isLive: boolean;
  isMcxOpen: boolean;
  isMarketClosed: boolean;
  isWeekendClosed: boolean;
  phase: MarketSessionPhase;
  weekdayIST: string;
  istDateLabel: string;
  istTimeLabel: string;
  title: string;
  message: string;
}

export type MarketWeekendStatus = MarketSessionStatus;

export function getIndianMarketSessionStatus(now = new Date()): MarketSessionStatus {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const weekdayIST = get('weekday');
  const hourRaw = Number(get('hour'));
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(get('minute'));
  const mins = hour * 60 + minute;

  const istDateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(now);

  const istTimeLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  const isWeekendClosed = weekdayIST === 'Saturday' || weekdayIST === 'Sunday';

  if (isWeekendClosed) {
    return {
      isLive: false,
      isMcxOpen: false,
      isMarketClosed: true,
      isWeekendClosed: true,
      phase: 'WEEKEND',
      weekdayIST,
      istDateLabel,
      istTimeLabel,
      title: `Market Closed · Today is ${weekdayIST}`,
      message: `Today is ${weekdayIST} — NSE & BSE markets are closed on Saturdays and Sundays. Showing last trading session settled prices; live ticks resume Monday at 09:15 IST.`,
    };
  }

  if (mins >= 15 * 60 + 40) {
    return {
      isLive: false,
      isMcxOpen: mins < 23 * 60 + 30,
      isMarketClosed: true,
      isWeekendClosed: false,
      phase: 'POST_CLOSE',
      weekdayIST,
      istDateLabel,
      istTimeLabel,
      title: 'Market Closed · Settled at 15:40 IST',
      message:
        'NSE & BSE regular trading closed at 15:30 IST and settled at 15:40 IST. Live equity and index ticks are paused until 09:15 IST on the next trading day.',
    };
  }

  if (mins < 9 * 60) {
    return {
      isLive: false,
      isMcxOpen: false,
      isMarketClosed: true,
      isWeekendClosed: false,
      phase: 'PRE_OPEN',
      weekdayIST,
      istDateLabel,
      istTimeLabel,
      title: 'Pre-Market · Session Opens at 09:15 IST',
      message:
        'Showing settled closing prices from the previous session. Live market ticks start at 09:00 IST.',
    };
  }

  return {
    isLive: true,
    isMcxOpen: true,
    isMarketClosed: false,
    isWeekendClosed: false,
    phase: 'LIVE',
    weekdayIST,
    istDateLabel,
    istTimeLabel,
    title: 'NSE & BSE Regular Trading Day',
    message: '',
  };
}

export const getIndianMarketWeekendStatus = getIndianMarketSessionStatus;

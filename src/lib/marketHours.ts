export interface MarketWeekendStatus {
  isWeekendClosed: boolean;
  weekdayIST: string;
  istDateLabel: string;
  istTimeLabel: string;
  title: string;
  message: string;
}

export function getIndianMarketWeekendStatus(now = new Date()): MarketWeekendStatus {
  const weekdayIST = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  }).format(now);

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

  return {
    isWeekendClosed,
    weekdayIST,
    istDateLabel,
    istTimeLabel,
    title: isWeekendClosed
      ? `Market Closed · Today is ${weekdayIST}`
      : 'NSE & BSE Regular Trading Day',
    message: isWeekendClosed
      ? `Today is ${weekdayIST} — NSE & BSE markets are closed on Saturdays and Sundays. Showing last trading session prices and setups; live market trading resumes Monday at 09:15 IST.`
      : '',
  };
}

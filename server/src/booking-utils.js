const DAY_MS = 24 * 60 * 60 * 1000;

export function nightsInStay(checkIn, checkOut) {
  const nights = [];
  for (let day = Date.parse(`${checkIn}T00:00:00.000Z`);
    day < Date.parse(`${checkOut}T00:00:00.000Z`);
    day += DAY_MS) {
    nights.push(new Date(day).toISOString().slice(0, 10));
  }
  return nights;
}

export function dateIntervalsOverlap(existing, requested) {
  return existing.checkIn < requested.checkOut && existing.checkOut > requested.checkIn;
}

export function calculateNightlyRates(basePrice, checkIn, checkOut) {
  return nightsInStay(checkIn, checkOut).map((date) => {
    const day = new Date(`${date}T00:00:00.000Z`);
    const month = day.getUTCMonth() + 1;
    const weekday = day.getUTCDay();
    const seasonalRate = month === 12 || month === 1
      ? { multiplier: 1.2, label: "Peak season" }
      : month === 10 || month === 11
        ? { multiplier: 1.1, label: "Festive season" }
        : month >= 7 && month <= 9
          ? { multiplier: 0.9, label: "Monsoon offer" }
          : { multiplier: 1, label: "Standard rate" };
    const isWeekend = weekday === 5 || weekday === 6;
    const multiplier = seasonalRate.multiplier * (isWeekend ? 1.15 : 1);

    return {
      date,
      rate: Math.round(basePrice * multiplier),
      label: isWeekend ? `${seasonalRate.label} + weekend` : seasonalRate.label
    };
  });
}

export function calculateStayTotal(nightlyRates, roomCount = 1) {
  return nightlyRates.reduce((total, night) => total + night.rate, 0) * roomCount;
}

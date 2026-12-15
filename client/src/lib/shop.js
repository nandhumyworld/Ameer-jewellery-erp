// Shop name from Settings (loaded once after login). Used on receipts, tags and messages.
let shopName = 'AMEER JEWELLERY';

export function setShopName(name) {
  if (name && String(name).trim()) shopName = String(name).trim();
}

export function getShopName() {
  return shopName;
}

// Today's date in shop time (India), as YYYY-MM-DD.
export function todayLocal() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

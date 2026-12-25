// Which memories are never put in front of someone unasked.
//
// Shared by the app (Home's look-back card) and the memories Edge
// Function (the Knowledge tab's weekly memory), so the two cannot
// drift apart. It lives here because a function can only be deployed
// with files under supabase/functions; keep it free of imports so both
// sides can load it.
//
// The family record holds the hard things as well as the happy ones --
// a death, a hospice admission, a diagnosis, a separation. They belong
// in the record and they are searchable, but not as a surprise on the
// screen when someone opens the app to log a phone call.
// Word boundaries matter here. An earlier version of this line used
// "er" for the emergency room; written without them it matched
// "father", "never" and "September", which would have held back
// almost the whole record. This keeps 403 of 444 entries eligible
// and holds back the 41 that are deaths, the memorial and the
// divorce.
const TENDER = /passed away|\bdied\b|\bdeath\b|funeral|memorial|celebration of life|hospice|cancer|alzheimer|diagnos|\bstroke\b|terminal|tumou?r|surgery|accident|emergency|\bER\b|divorce|miscarr|mammogram|bone density|wellness check|vaccinat|colonosc|epidural|cortisone|medicare|flu shot|insurance|pension|social security|unemployment|laid off|\$\d/i;

export function isTender(body: string): boolean {
  return TENDER.test(body);
}

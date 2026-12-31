type Area = "local" | "session";

const areaOf = (area: Area) =>
  area === "local" ? localStorage : sessionStorage;

export function readStored(area: Area, key: string) {
  try {
    return areaOf(area).getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(area: Area, key: string, value: string) {
  try {
    areaOf(area).setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStored(area: Area, key: string) {
  try {
    areaOf(area).removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** The 77 provinces, as written on a Thai plate, in dictionary order. */
// prettier-ignore
export const PROVINCES = [
  "กรุงเทพมหานคร", "กระบี่", "กาญจนบุรี", "กาฬสินธุ์", "กำแพงเพชร", "ขอนแก่น", "จันทบุรี",
  "ฉะเชิงเทรา", "ชลบุรี", "ชัยนาท", "ชัยภูมิ", "ชุมพร", "เชียงราย", "เชียงใหม่", "ตรัง", "ตราด",
  "ตาก", "นครนายก", "นครปฐม", "นครพนม", "นครราชสีมา", "นครศรีธรรมราช", "นครสวรรค์", "นนทบุรี",
  "นราธิวาส", "น่าน", "บึงกาฬ", "บุรีรัมย์", "ปทุมธานี", "ประจวบคีรีขันธ์", "ปราจีนบุรี", "ปัตตานี",
  "พระนครศรีอยุธยา", "พะเยา", "พังงา", "พัทลุง", "พิจิตร", "พิษณุโลก", "เพชรบุรี", "เพชรบูรณ์",
  "แพร่", "ภูเก็ต", "มหาสารคาม", "มุกดาหาร", "แม่ฮ่องสอน", "ยโสธร", "ยะลา", "ร้อยเอ็ด", "ระนอง",
  "ระยอง", "ราชบุรี", "ลพบุรี", "ลำปาง", "ลำพูน", "เลย", "ศรีสะเกษ", "สกลนคร", "สงขลา", "สตูล",
  "สมุทรปราการ", "สมุทรสงคราม", "สมุทรสาคร", "สระแก้ว", "สระบุรี", "สิงห์บุรี", "สุโขทัย",
  "สุพรรณบุรี", "สุราษฎร์ธานี", "สุรินทร์", "หนองคาย", "หนองบัวลำภู", "อ่างทอง", "อำนาจเจริญ",
  "อุดรธานี", "อุตรดิตถ์", "อุทัยธานี", "อุบลราชธานี",
];

// Short forms staff type for a province.
const SHORT: Record<string, string> = {
  กทม: "กรุงเทพมหานคร",
  อยุธยา: "พระนครศรีอยุธยา",
  โคราช: "นครราชสีมา",
};

/**
 * The provinces that match what is typed: those that start with it first,
 * then those that contain it. "จ.", "จ " or "จังหวัด" in front, spaces and
 * dots are ignored, and "กทม" finds Bangkok.
 */
export function findProvinces(typed: string): string[] {
  const words = typed.replace(/^\s*(จังหวัด|จ[.\s])/, "").replace(/[\s.]/g, "");
  if (!words) return PROVINCES;
  const short = SHORT[words];
  const starts = PROVINCES.filter((p) => p.startsWith(words));
  const within = PROVINCES.filter((p) => !p.startsWith(words) && p.includes(words));
  const found = [...starts, ...within];
  return short && !found.includes(short) ? [short, ...found] : found;
}

/**
 * A saved plate is one line, "ฆม4290 ชลบุรี". The form asks for the two parts
 * apart; a plate that does not end in a known province stays whole, so
 * nothing typed before is lost.
 */
export function splitPlate(plate: string | null): { number: string; province: string } {
  const text = (plate ?? "").trim();
  // A plate saved with its province only is the province alone.
  const province = PROVINCES.find((p) => text === p || text.endsWith(` ${p}`));
  return province
    ? { number: text.slice(0, -province.length).trim(), province }
    : { number: text, province: "" };
}

export function joinPlate(number: string | null, province: string | null): string | null {
  return [number?.trim(), province].filter(Boolean).join(" ") || null;
}

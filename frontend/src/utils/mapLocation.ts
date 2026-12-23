/**
 * อธิบายตำแหน่งของพิกัดตารางบนกริด playableSize x playableSize (x, y ในช่วง 1..playableSize):
 * แปลงพิกัดตัวเลขเป็นคำอธิบายตำแหน่ง เช่น "near the top-right corner" หรือ "in the middle of the map"
 * เพื่อใช้แสดงคำใบ้ตำแหน่งเป้าหมายในโหมดฝึกสอนหรือหน้าจอช่วยเหลือ
 */
export function describeArea(x: number, y: number, playableSize = 13): string {
  const lowThreshold = Math.ceil(playableSize / 3);
  const highThreshold = playableSize - Math.ceil(playableSize / 3) + 1;
  const col = x <= lowThreshold ? "left" : x >= highThreshold ? "right" : "middle";
  const row = y <= lowThreshold ? "top" : y >= highThreshold ? "bottom" : "middle";

  if (row === "middle" && col === "middle") return "in the middle of the map";
  if (row === "middle") return `along the ${col} edge`;
  if (col === "middle") return `along the ${row} edge`;
  return `near the ${row}-${col} corner`;
}

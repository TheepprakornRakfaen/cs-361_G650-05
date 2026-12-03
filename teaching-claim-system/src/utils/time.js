/*
 * ตัวช่วยเรื่องวันที่และเวลาสอน
 * เวลาสอนเก็บเป็น ชั่วโมง + นาที (ไม่ใช้ทศนิยม เพราะ 1.30 ชม. ทำให้คนงง)
 * และคิดเงินตามนาทีจริง
 */

// จำนวนนาทีของวันสอน 1 แถว
export function sessionMinutes(session) {
  return (
    Number(session?.hours || 0) * 60 +
    Number(session?.minutes || 0)
  );
}

// แปลงนาทีเป็นข้อความ เช่น 210 → "3 ชม. 30 นาที"
export function formatDuration(totalMinutes) {
  const minutesInt = Math.round(Number(totalMinutes) || 0);
  const hours = Math.floor(minutesInt / 60);
  const minutes = minutesInt % 60;

  if (hours && minutes) return `${hours} ชม. ${minutes} นาที`;
  if (hours) return `${hours} ชม.`;
  return `${minutes} นาที`;
}

// แปลงชั่วโมงทศนิยมแบบเก่าเป็น ชั่วโมง + นาที เช่น 1.5 → { hours: "1", minutes: "30" }
export function hoursToParts(decimalHours) {
  const totalMinutes = Math.round(Number(decimalHours || 0) * 60);

  return {
    hours: totalMinutes ? String(Math.floor(totalMinutes / 60)) : "",
    minutes: totalMinutes ? String(totalMinutes % 60) : "",
  };
}

// วันที่ YYYY-MM-DD → "13 พ.ย. 2569"
export function formatThaiDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) {
    return iso || "-";
  }

  return new Date(`${iso}T00:00:00`).toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// วันที่ (YYYY-MM-DD หรือ ISO จาก backend) → "ตุลาคม 2569"
export function formatThaiMonth(value) {
  const iso = String(value || "").slice(0, 10);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return "";
  }

  return new Date(`${iso}T00:00:00`).toLocaleDateString("th-TH", {
    month: "long",
    year: "numeric",
  });
}

// ปัดเงินเป็นทศนิยม 2 ตำแหน่ง
export function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

// แปลงชั่วโมงรวมของคำขอเดิมให้เป็นชั่วโมง/นาทีรายวันตอนเปิดแก้ไข (กรณี backend ส่งแค่วันที่ไม่มีชั่วโมงรายวัน)
export function resolveEditSessionParts(sessions = [], totalHours = 0) {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];

  const hasPerDay = sessions.some((s) => sessionMinutes(s) > 0);
  if (hasPerDay) {
    return sessions.map((s) => ({
      date: s.date || "",
      hours: s.hours ? String(s.hours) : "",
      minutes: s.minutes ? String(s.minutes) : "",
    }));
  }

  const totalMin = Math.round(Number(totalHours || 0) * 60);
  if (totalMin <= 0) {
    return sessions.map((s) => ({ date: s.date || "", hours: "", minutes: "" }));
  }

  const base = Math.floor(totalMin / sessions.length);
  const rem = totalMin % sessions.length;
  return sessions.map((s, idx) => {
    const mins = base + (idx < rem ? 1 : 0);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return {
      date: s.date || "",
      hours: mins > 0 ? String(h) : "",
      minutes: mins > 0 ? String(m) : "",
    };
  });
}

// ให้ node --test โหลดไฟล์ใน src ที่ import แบบไม่ใส่ .js ได้ (Vite รองรับ แต่ Node ไม่รองรับ)
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !/\.[cm]?js$/.test(specifier)) {
      return next(`${specifier}.js`, context);
    }
    throw error;
  }
}

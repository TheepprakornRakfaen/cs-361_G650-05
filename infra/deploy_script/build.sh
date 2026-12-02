#!/usr/bin/env bash
# =====================================================================
# build.sh - เตรียมโฟลเดอร์ build/ ให้ backend.yaml นำไปแพ็กและ deploy
#
# หน้าที่: ก๊อปโค้ด Lambda แต่ละตัวมาไว้ใน build/ แล้วติดตั้ง node_modules ให้ครบ
#          เพื่อให้ `aws cloudformation package` zip ขึ้น S3 ได้ทันที
#
# ผลลัพธ์:
#   build/<ชื่อ Lambda>/   โค้ด + node_modules (เฉพาะ dependencies ที่ใช้งานจริง)
#   build/migrate/         Lambda รัน migration + ไฟล์ sql
#   build/.hash/<ชื่อ>     hash ของโค้ดต้นฉบับที่ใช้ build รอบล่าสุด (ใช้ตัดสินว่าต้อง build ใหม่ไหม)
#   build/.hash/migrate.applied  hash ของ migrate ชุดที่รันสำเร็จล่าสุด (deploy.sh/update.sh เขียน)
#   build/.changed         รายชื่อ Lambda ที่ถูก build ใหม่ในรอบนี้ (ไว้ตรวจดู)
#
# build เฉพาะตัวที่เปลี่ยน (cache):
#   คำนวณ hash ของไฟล์ในโฟลเดอร์ต้นฉบับ (ไม่รวม node_modules และ *.md) แล้วเทียบกับรอบก่อน
#   ถ้าตรงกันจะ "ไม่แตะ" build/<ชื่อ> เลย zip ที่ได้ตอน package จึงเหมือนเดิมทุกไบต์
#   -> S3 key เดิม -> CloudFormation เห็นว่าไม่เปลี่ยน -> Lambda ตัวนั้นไม่ถูกอัปเดต
#   แก้ build.sh เมื่อไร hash ของทุกตัวเปลี่ยนตาม (build ใหม่ทั้งหมด) กันกรณีวิธี build เปลี่ยน
#
# ทำไมไม่ทำงานในโฟลเดอร์ต้นฉบับ:
#   build/ แยกจาก backend/ ไม่ทำให้ node_modules ปนในโค้ด
#   และ build/ ไม่ควร commit (อยู่ใน .gitignore)
#
# ทำไมไม่ใช้ Lambda layer:
#   โค้ดเราเป็น ESM (index.mjs) และ ESM ไม่ใช้ NODE_PATH ซึ่งเป็นที่ที่ layer วางไลบรารีไว้
#   จึงอาจ import 'pg' ไม่เจอ ติดตั้ง node_modules ไว้กับแต่ละ Lambda ปลอดภัยกว่า
#
# ใช้: bash infra/deploy_script/build.sh            build เฉพาะตัวที่เปลี่ยน (deploy.sh/update.sh เรียกให้เอง)
#      bash infra/deploy_script/build.sh --clean    ลบ build/ ทั้งหมดแล้ว build ใหม่ทุกตัว
#      CLEAN=1 bash infra/deploy_script/deploy.sh   ส่งต่อแบบเดียวกันผ่าน deploy.sh
# ต้องมี: npm, sha256sum และอินเทอร์เน็ต (ดาวน์โหลดแพ็กเกจ)
# =====================================================================

# -e  หยุดทันทีเมื่อคำสั่งใดล้มเหลว
# -u  ใช้ตัวแปรที่ไม่ได้ตั้งค่า = error (กันพิมพ์ชื่อตัวแปรผิดแล้วลบผิดที่)
# -o pipefail  ถ้าคำสั่งใดใน pipe ล้มเหลว ถือว่าทั้ง pipe ล้มเหลว
set -euo pipefail

# หาตำแหน่งรากของโปรเจกต์จากตำแหน่งของสคริปต์ (ขึ้นไป 2 ชั้น: deploy_script -> infra -> root)
# ทำให้รันจากโฟลเดอร์ไหนก็ได้
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC="$ROOT/backend/lambda/functions"   # โค้ดต้นฉบับของ Lambda ทั้งหมด
OUT="$ROOT/build"                      # ปลายทาง (เก็บไว้เป็น cache ระหว่างรอบ)
HASH_DIR="$OUT/.hash"                  # hash ของแต่ละ Lambda (อยู่นอกโฟลเดอร์ Lambda จึงไม่ติดไปใน zip)
CHANGED_FILE="$OUT/.changed"

command -v npm >/dev/null       || { echo "ไม่พบ npm"; exit 1; }
command -v sha256sum >/dev/null || { echo "ไม่พบ sha256sum"; exit 1; }

# --clean หรือ CLEAN=1 -> เริ่มใหม่หมด
if [ "${1:-}" = "--clean" ] || [ "${CLEAN:-0}" = "1" ]; then
  echo "==> --clean: ลบ build/ ทั้งหมด"
  rm -rf "$OUT"
fi
mkdir -p "$OUT" "$HASH_DIR"
: > "$CHANGED_FILE"                    # ล้างรายชื่อของรอบก่อน

# hash ของสคริปต์นี้เอง: ถ้าวิธี build เปลี่ยน ทุกตัวต้อง build ใหม่
SELF_HASH="$(sha256sum "${BASH_SOURCE[0]}" | cut -d' ' -f1)"

# hash_files <ไฟล์...> = hash รวมของ "ชื่อไฟล์ + เนื้อหา" (เรียงชื่อก่อน ผลจึงคงที่)
hash_files() {
  { echo "$SELF_HASH"; sha256sum "$@"; } | sha256sum | cut -d' ' -f1
}

# hash ของโฟลเดอร์ Lambda: ทุกไฟล์ ยกเว้น node_modules และ *.md (ไม่ได้ขึ้น Lambda)
# ใช้ path แบบ relative เพื่อให้ hash ไม่ขึ้นกับตำแหน่งของ repo บนเครื่อง
hash_lambda_dir() {
  (
    cd "$1"
    files=()
    while IFS= read -r -d '' f; do files+=("$f"); done < <(
      find . -type f ! -path './node_modules/*' ! -name '*.md' -print0 | LC_ALL=C sort -z
    )
    hash_files "${files[@]}"
  )
}

# up_to_date <ชื่อ> <hash> = จริงเมื่อ build รอบก่อนมี hash ตรงกันและ build ยังอยู่ครบ (มี pg)
up_to_date() {
  [ -f "$HASH_DIR/$1" ] && [ "$(cat "$HASH_DIR/$1")" = "$2" ] && [ -d "$OUT/$1/node_modules/pg" ]
}

built=0; skipped=0

# ---------- 1) Lambda ทุกตัวใน backend/lambda/functions ----------
# วนทุกโฟลเดอร์ย่อย ชื่อโฟลเดอร์ = ชื่อ Lambda ที่ backend.yaml อ้างถึง (CodeUri: ../build/<ชื่อ>)
for dir in "$SRC"/*/; do
  name="$(basename "$dir")"
  dest="$OUT/$name"
  h="$(hash_lambda_dir "$dir")"

  if up_to_date "$name" "$h"; then
    echo "==> skip  $name (โค้ดไม่เปลี่ยน)"
    skipped=$((skipped + 1))
    continue
  fi

  echo "==> build $name"
  rm -rf "$dest" "$HASH_DIR/$name"     # ลบ hash ก่อน ถ้า build ล้มกลางทาง รอบหน้าจะ build ใหม่

  # คัดลอกโค้ดทั้งโฟลเดอร์ แล้วลบสิ่งที่ไม่ต้องขึ้น Lambda:
  #   node_modules เก่า (จะติดตั้งใหม่ให้สะอาด) และไฟล์ README
  mkdir -p "$dest"
  cp -R "$dir/." "$dest/"
  rm -rf "$dest/node_modules" "$dest"/*.md

  # วงเล็บ ( ) = subshell: cd ข้างในไม่กระทบโฟลเดอร์ปัจจุบันของสคริปต์
  (
    cd "$dest"
    # ติดตั้งตาม dependencies ใน package.json (--omit=dev ไม่เอา devDependencies)
    # --no-audit --no-fund --silent ตัดข้อความรบกวนและการเรียกเครือข่ายที่ไม่จำเป็น
    npm install --omit=dev --no-audit --no-fund --silent
    # โค้ดทุกตัว import 'pg' แต่บางตัว (เช่น ClaimWorkflowAPI) ไม่ได้ประกาศใน package.json
    # ถ้าไม่มี pg จึงติดตั้งเพิ่มให้ใน build/ เท่านั้น (--no-save = ไม่แก้ package.json ต้นฉบับ)
    # ควรเพิ่ม pg ใน package.json ของ Lambda ตัวนั้นเองในภายหลัง
    if [ ! -d node_modules/pg ]; then
      echo "    package.json ไม่มี pg -> ติดตั้งเพิ่ม (ควรเพิ่มใน package.json ของ $name)"
      npm install --omit=dev --no-save --no-audit --no-fund --silent "pg@^8.13.0"
    fi
  )

  echo "$h" > "$HASH_DIR/$name"        # บันทึก hash เมื่อ build สำเร็จเท่านั้น
  echo "$name" >> "$CHANGED_FILE"
  built=$((built + 1))
done

# ลบ build ของ Lambda ที่ถูกลบออกจาก backend/ ไปแล้ว (กันของเก่าค้าง)
for old in "$OUT"/*/; do
  [ -d "$old" ] || continue
  name="$(basename "$old")"
  [ "$name" = "migrate" ] && continue
  if [ ! -d "$SRC/$name" ]; then
    echo "==> ลบ build/$name (ไม่มีต้นฉบับแล้ว)"
    rm -rf "$old" "$HASH_DIR/$name"
  fi
done

# ---------- 2) Lambda สำหรับรัน migration ----------
# RDS อยู่ใน private subnet เครื่องเราต่อตรงไม่ได้ จึงใช้ Lambda ใน VPC ต่อแทน
# ต้องมีทั้งโค้ด (infra/deploy_script/migrate/index.mjs) และไฟล์ SQL ในแพ็กเกจเดียวกัน
# ไฟล์ SQL = เฉพาะ 001_*.sql, 002_*.sql, ... ที่ระดับบนสุด (ไม่รวมโฟลเดอร์ _archive ที่เป็นของเก่า)
# ชื่อไฟล์เรียงตามเลขนำหน้า migrate/index.mjs จะรันตามลำดับนั้น
shopt -s nullglob

migration_files=(
  "$ROOT"/docs/database/migrations/[0-9][0-9][0-9]_*.sql
)

if (( ${#migration_files[@]} == 0 )); then
  echo "ERROR: No migration SQL files found"
  exit 1
fi

# hash ของ migrate = โค้ด runner + ไฟล์ SQL ทุกไฟล์ (เพิ่มไฟล์ใหม่/แก้ไฟล์ = build ใหม่)
mig_hash="$(
  cd "$ROOT"
  rel=("infra/deploy_script/migrate/index.mjs")
  for f in "${migration_files[@]}"; do rel+=("${f#"$ROOT"/}"); done
  hash_files "${rel[@]}"
)"

if up_to_date "migrate" "$mig_hash"; then
  echo "==> skip  migrate (โค้ดและไฟล์ SQL ไม่เปลี่ยน)"
  skipped=$((skipped + 1))
else
  echo "==> build migrate"
  rm -rf "$OUT/migrate" "$HASH_DIR/migrate"
  mkdir -p "$OUT/migrate/sql"
  cp "$ROOT/infra/deploy_script/migrate/index.mjs" "$OUT/migrate/"
  cp -- "${migration_files[@]}" "$OUT/migrate/sql/"
  (
    cd "$OUT/migrate"
    npm init -y >/dev/null                                      # สร้าง package.json เปล่าให้ npm ติดตั้งลงได้
    npm install --omit=dev --no-audit --no-fund --silent "pg@^8.13.0"
  )
  echo "$mig_hash" > "$HASH_DIR/migrate"
  echo "migrate" >> "$CHANGED_FILE"
  built=$((built + 1))
fi

echo
echo "สรุป: build ใหม่ $built ตัว, ข้าม $skipped ตัว"
if [ -s "$CHANGED_FILE" ]; then
  echo "Lambda ที่ build ใหม่ (จะถูกอัปเดตตอน deploy):"
  sed 's/^/  - /' "$CHANGED_FILE"
fi
echo
echo "ขนาดของแต่ละ Lambda (Lambda จำกัด 250 MB หลังแตก zip):"
du -sh "$OUT"/*/

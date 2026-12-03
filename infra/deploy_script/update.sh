#!/usr/bin/env bash
# =====================================================================
# update.sh - อัปเดตเฉพาะ backend ที่มีการแก้ไขในเครื่อง (หลังจากเคยรัน deploy.sh แล้ว)
#
# ลำดับการทำงาน:
#   0) ตรวจ credentials และตรวจว่า stack มีอยู่แล้ว
#   1) build แบบ cache   build.sh จะ build ใหม่เฉพาะ Lambda ที่โค้ดเปลี่ยน
#   2) package           อัปโหลด zip ขึ้น S3 (zip ที่ไม่เปลี่ยนจะได้ S3 key เดิม ไม่อัปโหลดซ้ำ)
#   3) deploy backend    CloudFormation อัปเดตเฉพาะ Lambda/resource ที่เปลี่ยนจริง
#   4) migration         รันเฉพาะเมื่อไฟล์ SQL หรือ runner เปลี่ยนจากที่รันสำเร็จครั้งล่าสุด
#   5) สรุป              แสดง Lambda ที่ถูกอัปเดตในรอบนี้
#
# ต่างจาก deploy.sh:
#   * ไม่แตะ network stack (VPC/RDS) และไม่สร้างผู้ใช้ Cognito
#   * ไม่ต้อง export DB_PASSWORD: พารามิเตอร์ทุกตัวของ backend stack ใช้ค่าเดิม (UsePreviousValue)
#   * ถ้าแก้ network.yaml หรืออยากเปลี่ยนพารามิเตอร์ (เช่น CORS) ให้ใช้ deploy.sh แทน
#
# ตัวเลือก (ตั้งเป็น environment variable):
#   DRY_RUN=1       build + package แล้ว "แสดงรายการที่จะเปลี่ยน" โดยไม่ deploy จริง
#   CLEAN=1         ลบ build/ แล้ว build ใหม่ทุกตัว (ทุก Lambda จะถูกอัปเดต)
#   SKIP_MIGRATE=1  ไม่รัน migration แม้มีไฟล์ SQL ใหม่
#   PREFIX, NET_STACK, BACKEND_STACK, ARTIFACT_BUCKET, AWS_REGION  ต้องตรงกับตอน deploy
#
# โหมดอัปเดตตรง (ไม่ผ่าน CloudFormation) สำหรับ Lambda ที่สร้างผ่าน Console เช่น GRP05-*:
#   ใช้ให้เองเมื่อไม่พบ backend stack หรือตั้ง DIRECT=1 (DIRECT=0 = บังคับใช้ stack)
#   build แล้ว zip โฟลเดอร์ backend/lambda/functions/<ชื่อ> อัปโหลดเข้าฟังก์ชัน ${FUNCTION_PREFIX}<ชื่อ>
#   ด้วย update-function-code ข้ามตัวที่โค้ดไม่เปลี่ยนจากที่อัปโหลดครั้งล่าสุด (build/.hash/direct-*)
#   และข้ามฟังก์ชันที่ไม่มีบน AWS (ไม่สร้างใหม่)
#   ไม่แก้ config ของ Lambda (env, role, timeout, VPC), ไม่แตะ API Gateway และไม่รัน migration
#   รอบแรกยังไม่มี hash ที่จำไว้ ทุกตัวจะถูกอัปโหลด ควรรัน DRY_RUN=1 ดูก่อน
#   ตัวเลือกเพิ่ม: FUNCTION_PREFIX (ค่าตั้งต้น GRP05-), FORCE=1 อัปโหลดทุกตัว,
#                 ONLY="ClaimUserRequest ..." อัปเดตเฉพาะที่ระบุ (ชื่อโฟลเดอร์)
#   ต้องมี zip (บน Windows/Git Bash ใช้ tar.exe ของ Windows แทนให้เอง)
#
# ใช้: bash infra/deploy_script/update.sh
#      DRY_RUN=1 bash infra/deploy_script/update.sh
#      ONLY="ClaimsPeriodTermCourses" bash infra/deploy_script/update.sh
# =====================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT_DIR="$ROOT/infra/deploy_script"

# ---------- ค่าตั้งต้น (ต้องตรงกับ deploy.sh) ----------
PREFIX="${PREFIX:-cs361}"
NET_STACK="${NET_STACK:-cs361-net-test}"
BACKEND_STACK="${BACKEND_STACK:-cs361-backend-test}"
export AWS_DEFAULT_REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
# template มีภาษาไทย: บังคับ AWS CLI อ่านไฟล์เป็น UTF-8 (บน Windows ค่าเริ่มต้นเป็น cp1252/cp874 จะ error "charmap codec can't decode")
export AWS_CLI_FILE_ENCODING="${AWS_CLI_FILE_ENCODING:-UTF-8}"
BACKEND_TEMPLATE="$ROOT/infra/backend.yaml"
PACKAGED="$ROOT/build/packaged-backend.yaml"

command -v aws >/dev/null || { echo "ไม่พบ aws cli"; exit 1; }

stack_output() {
  aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}

# สถานะของ stack (ไม่มี stack = NONE)
stack_status() {
  aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].StackStatus" --output text 2>/dev/null || echo "NONE"
}

# ---------- 0) ตรวจ credentials และ stack ----------
echo "==> ตรวจ credentials"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)" \
  || { echo "credentials ใช้ไม่ได้/หมดอายุ (Learner Lab อยู่ได้ประมาณ 4 ชม.)"; exit 1; }
echo "    account=$ACCOUNT region=$AWS_DEFAULT_REGION"

# ---------- โหมดอัปเดตตรง: ไม่มี backend stack (สร้างผ่าน Console) หรือตั้ง DIRECT=1 ----------
# path สำหรับโปรแกรมของ Windows (aws.exe, tar.exe) บน Git Bash; Linux/CloudShell ใช้ตามเดิม
win_path() {
  if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi
}

# make_zip <โฟลเดอร์> <ไฟล์ zip> : เนื้อหาในโฟลเดอร์อยู่ที่ราก zip (index.mjs ต้องอยู่ชั้นบนสุด)
make_zip() {
  local src="$1" dest="$2"
  rm -f "$dest"
  if command -v zip >/dev/null; then
    (cd "$src" && zip -qr -X "$dest" .)
  elif [ -x /c/Windows/System32/tar.exe ]; then
    # tar.exe ของ Windows (bsdtar) สร้าง zip ได้ด้วย -a เมื่อชื่อไฟล์ลงท้าย .zip
    local entries=()
    while IFS= read -r -d '' f; do entries+=("$(basename "$f")"); done < <(
      find "$src" -mindepth 1 -maxdepth 1 -print0
    )
    (cd "$src" && /c/Windows/System32/tar.exe -a -cf "$(win_path "$dest")" "${entries[@]}")
  else
    echo "ไม่พบโปรแกรมสร้าง zip (ติดตั้ง zip หรือรันบน CloudShell)"; exit 1
  fi
}

# อยู่ในรายการ ONLY ไหม (ไม่ตั้ง ONLY = ทุกตัว)
in_only() {
  [ -z "${ONLY:-}" ] && return 0
  local x; for x in $ONLY; do [ "$x" = "$1" ] && return 0; done
  return 1
}

list_items() { if [ "$#" -eq 0 ]; then echo "  (ไม่มี)"; else printf '  - %s\n' "$@"; fi; }

update_direct() {
  local FUNCTION_PREFIX="${FUNCTION_PREFIX:-GRP05-}"
  local SRC="$ROOT/backend/lambda/functions" OUT="$ROOT/build"
  local HASH_DIR="$OUT/.hash" ZIP_DIR="$OUT/.zip"
  local MAX_ZIP_BYTES=$((50 * 1024 * 1024))   # Lambda รับ zip ที่อัปโหลดตรงได้ไม่เกิน 50 MB
  export MSYS_NO_PATHCONV=1                     # Git Bash: ไม่แปลง path ในอาร์กิวเมนต์ของ aws.exe

  echo "==> ไม่ใช้ CloudFormation: อัปเดตโค้ดเข้า Lambda ${FUNCTION_PREFIX}* โดยตรง"
  echo "    (ไม่พบ stack $BACKEND_STACK หรือตั้ง DIRECT=1; ตั้ง DIRECT=0 เพื่อบังคับใช้ stack)"
  [ "${DRY_RUN:-0}" = "1" ] && echo "    DRY_RUN=1: แสดงรายการเท่านั้น ไม่อัปโหลดจริง"

  echo "==> build (เฉพาะ Lambda ที่โค้ดเปลี่ยน)"
  bash "$SCRIPT_DIR/build.sh"
  mkdir -p "$ZIP_DIR"

  local updated=() planned=() unchanged=() missing=() failed=()
  local dir name fn h applied_file applied last zip_file size
  for dir in "$SRC"/*/; do
    name="$(basename "$dir")"
    in_only "$name" || continue
    fn="$FUNCTION_PREFIX$name"
    h="$(cat "$HASH_DIR/$name")"
    applied_file="$HASH_DIR/direct-$fn"
    applied="$(cat "$applied_file" 2>/dev/null || true)"

    if [ "$h" = "$applied" ] && [ "${FORCE:-0}" != "1" ]; then
      echo "==> skip   $fn (โค้ดเหมือนที่อัปโหลดครั้งล่าสุด)"
      unchanged+=("$fn"); continue
    fi

    if ! last="$(aws lambda get-function-configuration --function-name "$fn" \
                   --query LastModified --output text 2>&1)"; then
      if [[ "$last" == *ResourceNotFoundException* ]]; then
        echo "==> skip   $fn (ไม่พบฟังก์ชันนี้บน AWS)"
        missing+=("$fn")
      else
        # เช่น AccessDenied เมื่อ session ของ Learner Lab หมด (sts ยังตอบได้แต่ lambda ถูกปฏิเสธ)
        if [[ "$last" == *AccessDenied* ]]; then
          echo "==> FAIL   $fn: ไม่มีสิทธิ์ (AccessDenied) session ของ Learner Lab อาจหมดแล้ว ให้ Start Lab แล้วตั้ง credentials ใหม่"
        else
          echo "==> FAIL   $fn: $last"
        fi
        failed+=("$fn")
      fi
      continue
    fi

    if [ "${DRY_RUN:-0}" = "1" ]; then
      echo "==> จะอัปเดต $fn (บน AWS แก้ล่าสุด $last)"
      planned+=("$fn"); continue
    fi

    zip_file="$ZIP_DIR/$name.zip"
    make_zip "$OUT/$name" "$zip_file"
    size="$(wc -c < "$zip_file")"
    if [ "$size" -gt "$MAX_ZIP_BYTES" ]; then
      echo "==> FAIL   $fn: zip ใหญ่ $((size / 1024 / 1024)) MB เกิน 50 MB อัปโหลดตรงไม่ได้"
      failed+=("$fn"); continue
    fi

    echo "==> update $fn ($((size / 1024)) KB)"
    if aws lambda update-function-code --function-name "$fn" \
         --zip-file "fileb://$(win_path "$zip_file")" \
         --query "[LastModified,CodeSha256]" --output text \
       && aws lambda wait function-updated-v2 --function-name "$fn"; then
      echo "$h" > "$applied_file"         # บันทึกเมื่อสำเร็จเท่านั้น รอบหน้าจะไม่อัปโหลดซ้ำ
      updated+=("$fn")
    else
      echo "    อัปเดต $fn ไม่สำเร็จ"
      failed+=("$fn")
    fi
  done

  echo
  echo "====================================================="
  if [ "${DRY_RUN:-0}" = "1" ]; then
    echo "จะอัปเดต:";           list_items "${planned[@]+"${planned[@]}"}"
  else
    echo "อัปเดตแล้ว:";         list_items "${updated[@]+"${updated[@]}"}"
  fi
  echo "ข้าม (โค้ดไม่เปลี่ยน):"; list_items "${unchanged[@]+"${unchanged[@]}"}"
  echo "ข้าม (ไม่มีบน AWS):";   list_items "${missing[@]+"${missing[@]}"}"
  echo "ล้มเหลว:";             list_items "${failed[@]+"${failed[@]}"}"
  echo "หมายเหตุ: โหมดนี้ไม่รัน migration และไม่แก้ config ของ Lambda/API Gateway"
  echo "====================================================="
  [ "${#failed[@]}" -eq 0 ]
}

if [ "${DIRECT:-}" = "1" ] || { [ "${DIRECT:-}" != "0" ] && [ "$(stack_status "$BACKEND_STACK")" = "NONE" ]; }; then
  update_direct
  exit $?
fi

for s in "$NET_STACK" "$BACKEND_STACK"; do
  st="$(stack_status "$s")"
  case "$st" in
    NONE)
      echo "ไม่พบ stack $s -> ยังไม่เคย deploy ให้รัน deploy.sh ก่อน"; exit 1 ;;
    *_IN_PROGRESS)
      echo "stack $s กำลังทำงานอยู่ ($st) รอให้เสร็จก่อนแล้วค่อยรันใหม่"; exit 1 ;;
    ROLLBACK_COMPLETE|*FAILED)
      echo "stack $s อยู่ในสถานะ $st อัปเดตต่อไม่ได้ ดู Events ใน CloudFormation หรือใช้ deploy.sh"; exit 1 ;;
  esac
  echo "    $s: $st"
done

# ---------- 1) build เฉพาะตัวที่เปลี่ยน ----------
echo "==> build (เฉพาะ Lambda ที่โค้ดเปลี่ยน)"
bash "$SCRIPT_DIR/build.sh"

# ---------- 2) package ----------
ARTIFACT_BUCKET="${ARTIFACT_BUCKET:-$PREFIX-artifacts-$ACCOUNT-$AWS_DEFAULT_REGION}"
aws s3api head-bucket --bucket "$ARTIFACT_BUCKET" 2>/dev/null \
  || { echo "ไม่พบ bucket $ARTIFACT_BUCKET (deploy.sh เป็นคนสร้าง) ตรวจ ARTIFACT_BUCKET/PREFIX"; exit 1; }

echo "==> package backend (zip ที่ไม่เปลี่ยนจะไม่ถูกอัปโหลดซ้ำ)"
aws cloudformation package \
  --template-file "$BACKEND_TEMPLATE" \
  --s3-bucket "$ARTIFACT_BUCKET" \
  --output-template-file "$PACKAGED" >/dev/null

# ---------- 3) deploy backend ----------
# ไม่ส่ง --parameter-overrides: aws cli จะใช้ค่าเดิมของทุกพารามิเตอร์ (UsePreviousValue)
# จึงไม่ต้องรู้ DB_PASSWORD และไม่เปลี่ยนค่าที่ตั้งไว้ตอน deploy.sh
DEPLOY_ARGS=(
  --stack-name "$BACKEND_STACK"
  --template-file "$PACKAGED"
  --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND
  --no-fail-on-empty-changeset
)

if [ "${DRY_RUN:-0}" = "1" ]; then
  echo "==> DRY_RUN: สร้าง change set เพื่อดูว่าจะเปลี่ยนอะไร (ยังไม่ deploy)"
  out="$(env -u AWS_CLI_FILE_ENCODING aws cloudformation deploy "${DEPLOY_ARGS[@]}" --no-execute-changeset 2>&1)" || { echo "$out"; exit 1; }
  cs_arn="$(grep -o 'arn:aws:cloudformation:[^ ]*changeSet/[^ ]*' <<<"$out" | head -n 1 || true)"
  if [ -z "$cs_arn" ]; then
    echo "    ไม่มีอะไรเปลี่ยน"
  else
    aws cloudformation describe-change-set --change-set-name "$cs_arn" \
      --query "Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]" \
      --output table
    aws cloudformation delete-change-set --change-set-name "$cs_arn"   # ลบทิ้ง ไม่ให้ค้าง
    echo "    (ลบ change set ทดลองแล้ว ยังไม่มีการเปลี่ยนแปลงจริง)"
  fi
  exit 0
fi

START_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "==> deploy backend stack: $BACKEND_STACK"
env -u AWS_CLI_FILE_ENCODING aws cloudformation deploy "${DEPLOY_ARGS[@]}"

# ---------- 4) migration (เฉพาะเมื่อไฟล์ SQL หรือ runner เปลี่ยนจากที่รันไปล่าสุด) ----------
# เทียบ hash ของ build/migrate กับ hash ที่บันทึกไว้หลัง migration สำเร็จครั้งล่าสุด
# (ไม่ใช้ build/.changed เพราะถ้าเคยรัน DRY_RUN ไว้ build จะถูก cache แล้ว รายชื่อรอบนี้จะว่าง)
MIG_HASH="$(cat "$ROOT/build/.hash/migrate" 2>/dev/null || true)"
MIG_APPLIED="$(cat "$ROOT/build/.hash/migrate.applied" 2>/dev/null || true)"
if [ "$MIG_HASH" = "$MIG_APPLIED" ]; then
  echo "==> ไฟล์ SQL ไม่เปลี่ยนจากที่รันล่าสุด ข้าม migration"
elif [ "${SKIP_MIGRATE:-0}" = "1" ]; then
  echo "==> ข้าม migration (SKIP_MIGRATE=1) ทั้งที่ไฟล์ SQL หรือ runner เปลี่ยน"
else
  MIGRATE_FN="$(stack_output "$BACKEND_STACK" MigrateFunctionName)"
  echo "==> ไฟล์ SQL หรือ runner เปลี่ยน -> รัน migration ด้วย $MIGRATE_FN"
  echo "    (ไฟล์ที่เคยรันแล้วจะถูกข้าม เพราะจดไว้ในตาราง schema_migrations)"
  RESULT_FILE="$(mktemp)"
  FN_ERROR="$(aws lambda invoke --function-name "$MIGRATE_FN" \
    --cli-binary-format raw-in-base64-out --payload '{}' \
    --query FunctionError --output text "$RESULT_FILE")"
  cat "$RESULT_FILE"; echo
  rm -f "$RESULT_FILE"
  if [ "$FN_ERROR" != "None" ]; then
    echo "migration ล้มเหลว (ดู CloudWatch Logs ของ $MIGRATE_FN)"
    exit 1
  fi
  echo "$MIG_HASH" > "$ROOT/build/.hash/migrate.applied"
fi

# ---------- 5) สรุป ----------
echo
echo "====================================================="
echo "Lambda ที่ CloudFormation อัปเดตในรอบนี้:"
# JMESPath เทียบเวลาที่เป็น string ไม่ได้ จึงดึงมาทั้งหมดแล้วเทียบ 19 ตัวแรก (YYYY-MM-DDTHH:MM:SS, UTC) ใน awk
aws cloudformation describe-stack-resources --stack-name "$BACKEND_STACK" \
  --query "StackResources[?ResourceType=='AWS::Lambda::Function'].[PhysicalResourceId,LastUpdatedTimestamp]" \
  --output text \
  | awk -v since="${START_TIME:0:19}" '
      substr($2, 1, 19) >= since { print "  - " $1 " (" substr($2, 1, 19) " UTC)"; n++ }
      END { if (!n) print "  (ไม่มี)" }'
echo "API URL: $(stack_output "$BACKEND_STACK" ApiUrl)"
echo "====================================================="

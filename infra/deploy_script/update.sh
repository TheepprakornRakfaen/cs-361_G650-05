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
# ใช้: bash infra/deploy_script/update.sh
#      DRY_RUN=1 bash infra/deploy_script/update.sh
# =====================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT_DIR="$ROOT/infra/deploy_script"

# ---------- ค่าตั้งต้น (ต้องตรงกับ deploy.sh) ----------
PREFIX="${PREFIX:-cs361}"
NET_STACK="${NET_STACK:-cs361-net-test}"
BACKEND_STACK="${BACKEND_STACK:-cs361-backend-test}"
export AWS_DEFAULT_REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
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
  out="$(aws cloudformation deploy "${DEPLOY_ARGS[@]}" --no-execute-changeset 2>&1)" || { echo "$out"; exit 1; }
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
aws cloudformation deploy "${DEPLOY_ARGS[@]}"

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

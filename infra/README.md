# infra/ - Infrastructure as Code (CloudFormation)

โฟลเดอร์นี้สร้างระบบ backend ของ CS361 (กลุ่ม GRP05) บน AWS ด้วยคำสั่งเดียว แทนการคลิกสร้างใน Console ทีละอย่าง
ใช้ **AWS CloudFormation** (ส่วนของ Lambda/API ใช้ส่วนขยาย SAM) และสคริปต์ bash ที่ `deploy_script/`

> ขอบเขต: automation ของการ build และ deploy ฝั่ง backend เท่านั้น
> Frontend (Amplify) ยังตั้งค่าด้วยมือ ดู [ขั้นตอนหลังสคริปต์จบ](#ขั้นตอนหลังสคริปต์จบ-ทำด้วยมือ)

---

## 1. สิ่งที่สร้างให้

| Stack | ไฟล์ | สร้างอะไร |
|---|---|---|
| `cs361-net-test` | `network.yaml` | VPC, subnet 3 ก้อน (Lambda 1 + DB 2), route table (ไม่มีทางออกอินเทอร์เน็ต), S3 Gateway และ Cognito interface endpoints, Security Group, RDS PostgreSQL (Single-AZ), S3 bucket เก็บไฟล์หลักฐาน (private) |
| `cs361-backend-test` | `backend.yaml` | Cognito (User Pool, App client, กลุ่ม TEACHER/TA/REVIEWER/APPROVER/ADMIN), Lambda 7 ตัว + Lambda รัน migration (ใช้ `LabRole`), API Gateway (REST, stage `v2`, Cognito authorizer, CORS) |

ลำดับสำคัญ: **network ต้องสร้างก่อน backend** เพราะ backend ดึงค่า (subnet, security group, endpoint ของ RDS, ชื่อ bucket)
จาก Output ของ network ผ่าน `Fn::ImportValue`

```
network.yaml  --(Export)-->  backend.yaml
 VPC, RDS, S3                 Lambda, API, Cognito
```

## 2. โครงสร้างไฟล์

```
infra/
├── network.yaml            # VPC + RDS + S3
├── backend.yaml            # Cognito + Lambda + API Gateway (SAM)
├── README.md               # เอกสารนี้
└── deploy_script/
    ├── build.sh            # เตรียมโค้ด Lambda ลง build/
    ├── deploy.sh           # สร้างทั้งระบบ
    ├── update.sh           # อัปเดตเฉพาะ backend ที่แก้ในเครื่อง (หลัง deploy แล้ว)
    ├── destroy.sh          # ลบทั้งระบบ
    └── migrate/index.mjs   # Lambda ชั่วคราวสำหรับรัน SQL migration
```

`build/` ถูกสร้างตอนรันสคริปต์ **ห้าม commit** (อยู่ใน `.gitignore` แล้ว)
และถูกเก็บไว้เป็น cache ระหว่างรอบ ลบแล้ว build ใหม่ทั้งหมดได้ด้วย `bash infra/deploy_script/build.sh --clean`

## 3. วิธี deploy ทีละขั้น (ผ่าน CloudShell)

```bash
# 1) ดึงโค้ด
git clone https://github.com/<ชื่อ>/<repo>.git
cd <repo>
git checkout <branch>

# 2) ตั้งชื่อผู้ใช้และรหัสผ่าน (ห้ามมีช่องว่างรอบ = และไม่ต้องเขียนลงไฟล์)
export DB_USERNAME='claims_admin'                   # ชื่อผู้ใช้ admin ของฐานข้อมูล (ไม่ตั้ง = claims_admin)
export DB_PASSWORD='ตัวอักษรและตัวเลขเท่านั้น'     # รหัสฐานข้อมูล อย่างน้อย 8 ตัว
export SEED_PASSWORD='Claim1234'                    # รหัสผู้ใช้ทดสอบ (ไม่ตั้ง = ข้ามขั้นสร้างผู้ใช้)

# 3) รัน
bash infra/deploy_script/deploy.sh
```

ใช้เวลาราว 15-20 นาที ส่วนใหญ่คือรอ RDS อย่าปิดแท็บ
ถ้า CloudShell หลุดกลางคัน รันคำสั่งเดิมซ้ำได้ (สคริปต์รันซ้ำได้)

### ข้อกำหนดของชื่อผู้ใช้และรหัสผ่าน

| ตัวแปร | กติกา |
|---|---|
| `DB_USERNAME` | ขึ้นต้นด้วยตัวอักษร ตามด้วยตัวอักษร/ตัวเลข/`_` ไม่เกิน 63 ตัว ห้ามใช้คำสงวนของ RDS เช่น `admin`, `postgres` **ตั้งได้ตอนสร้าง RDS ครั้งแรกเท่านั้น** ถ้าไม่ตรงกับ stack เดิม สคริปต์จะหยุด (เปลี่ยนชื่อ = RDS ถูกสร้างใหม่ ข้อมูลหาย) |
| `DB_PASSWORD` | 8 ตัวขึ้นไป ใช้ตัวอักษรและตัวเลขเท่านั้น (จะถูกต่อเข้า `DATABASE_URL`; RDS ไม่รับ `/ @ "` และช่องว่าง) |
| `SEED_PASSWORD` | ตามนโยบาย Cognito: 8 ตัวขึ้นไป มีตัวพิมพ์เล็ก ตัวพิมพ์ใหญ่ และตัวเลข |

### สคริปต์ทำอะไรบ้าง (ตามลำดับ)

| ขั้น | สิ่งที่ทำ |
|---|---|
| 0 | ตรวจ credentials และหา ARN ของ `LabRole` |
| 1 | `build.sh` สร้าง `build/` และติดตั้ง `node_modules` ให้ Lambda แต่ละตัว (build เฉพาะตัวที่โค้ดเปลี่ยน ครั้งแรก build ทุกตัว) |
| 2 | สร้าง S3 bucket พัก zip (`<prefix>-artifacts-<account>-<region>`) ถ้ายังไม่มี |
| 3 | deploy `network.yaml` (เลือก AZ ของ subnet Lambda ที่ Cognito endpoint รองรับให้เอง และลบ stack ที่ค้าง `ROLLBACK_COMPLETE` ก่อน) |
| 4 | `package` อัปโหลดโค้ด Lambda ขึ้น S3 แล้ว deploy `backend.yaml` |
| 5 | เรียก Lambda `ClaimMigrate` รัน SQL `docs/database/migrations/001-004` |
| 6 | สร้างผู้ใช้ทดสอบใน Cognito (ถ้าตั้ง `SEED_PASSWORD`) |
| 7 | พิมพ์ค่าที่ต้องใส่ใน Amplify |

### ขั้นตอนหลังสคริปต์จบ (ทำด้วยมือ)

สคริปต์พิมพ์ค่าสามตัวนี้ออกมา ให้นำไปใส่ใน **Amplify > App settings > Environment variables**
แล้วกด **Redeploy** (ค่า `VITE_*` ถูกฝังตอน build ต้อง build ใหม่)

```
VITE_API_URL=...
VITE_COGNITO_USER_POOL_ID=...
VITE_COGNITO_CLIENT_ID=...
```

## 4. ตัวแปรที่เปลี่ยนได้

ตั้งก่อนรัน เช่น `NET_STACK=my-net bash infra/deploy_script/deploy.sh`
ถ้าไม่ตั้งจะใช้ค่าตั้งต้น

| ตัวแปร | ค่าตั้งต้น | ใช้ทำอะไร |
|---|---|---|
| `DB_PASSWORD` | (บังคับ) | รหัสผ่าน RDS |
| `DB_USERNAME` | `claims_admin` | ชื่อผู้ใช้ admin ของ RDS (ส่งให้ทั้ง network และ backend) |
| `SEED_PASSWORD` | (ไม่บังคับ) | รหัสผู้ใช้ทดสอบ |
| `AZ_LAMBDA` | AZ แรกที่ Cognito endpoint รองรับ | AZ ของ subnet Lambda (stack เดิมใช้ค่าเดิม) |
| `CREATE_ADMIN_ROLE` | `false` | `true` = สร้าง IAM role แยกให้ Lambda Admin (Learner Lab สร้าง role ไม่ได้ จึงใช้ `LabRole`) |
| `PREFIX` | `cs361` | คำนำหน้าชื่อ resource |
| `NET_STACK` | `cs361-net-test` | ชื่อ stack network (backend ใช้ชื่อนี้ import ค่า) |
| `BACKEND_STACK` | `cs361-backend-test` | ชื่อ stack backend |
| `FUNCTION_PREFIX` | `GRP05-test-` | คำนำหน้าชื่อ Lambda (`-test-` กันชื่อชนกับ Lambda ตัวจริง) |
| `CORS_ORIGIN` | `*` | origin ของเว็บ ใช้จริงควรเป็นโดเมน Amplify |
| `ARTIFACT_BUCKET` | `<prefix>-artifacts-<account>-<region>` | bucket พัก zip |
| `AWS_REGION` | `us-east-1` | region |

`destroy.sh` ต้องใช้ชื่อ `PREFIX`, `NET_STACK`, `BACKEND_STACK` เดียวกับตอน deploy

## 5. การปรับปรุงระบบหลัง deploy แล้ว

### 5.1 แก้แค่ backend: ใช้ `update.sh` (แนะนำ)

ใช้เมื่อแก้โค้ดใน `backend/lambda/functions/*`, แก้ `backend.yaml` หรือเพิ่มไฟล์ SQL ใน `docs/database/migrations/`
ไม่ต้อง export `DB_PASSWORD` (พารามิเตอร์ทุกตัวของ backend stack ใช้ค่าเดิม)

```bash
# ดูก่อนว่าจะเปลี่ยนอะไร (ไม่ deploy จริง)
DRY_RUN=1 bash infra/deploy_script/update.sh

# อัปเดตจริง
bash infra/deploy_script/update.sh
```

| ขั้น | สิ่งที่ทำ |
|---|---|
| 0 | ตรวจ credentials และสถานะของ stack (ต้องเคยรัน `deploy.sh` แล้ว) |
| 1 | `build.sh` build ใหม่เฉพาะ Lambda ที่โค้ดเปลี่ยน |
| 2 | `package` อัปโหลดเฉพาะ zip ที่เปลี่ยน (zip ที่ไม่เปลี่ยนได้ S3 key เดิม) |
| 3 | deploy `backend.yaml` CloudFormation อัปเดตเฉพาะ Lambda/resource ที่เปลี่ยน |
| 4 | รัน migration เฉพาะเมื่อไฟล์ SQL หรือ runner เปลี่ยนจากที่รันสำเร็จครั้งล่าสุด |
| 5 | แสดงรายชื่อ Lambda ที่ถูกอัปเดตในรอบนี้ |

ตัวเลือก: `DRY_RUN=1` ดูรายการที่จะเปลี่ยน, `CLEAN=1` build ใหม่ทุกตัว, `SKIP_MIGRATE=1` ไม่รัน migration
ถ้า deploy ด้วยชื่อ stack หรือ `PREFIX` ที่ไม่ใช่ค่าตั้งต้น ต้องตั้งค่าเดียวกันก่อนรัน

### 5.2 แก้ network หรือเปลี่ยนพารามิเตอร์: ใช้ `deploy.sh`

แก้ไฟล์ แล้ว **รัน `deploy.sh` ซ้ำ** (ไม่ต้องลบของเดิม) CloudFormation เทียบกับของที่มีอยู่ และอัปเดตเฉพาะส่วนที่เปลี่ยน

| เปลี่ยนอะไร | ผล |
|---|---|
| โค้ดใน `backend/lambda/functions/*` | build ใหม่เฉพาะตัวที่เปลี่ยน แล้วอัปเดตเฉพาะ Lambda ตัวนั้น |
| ค่าใน `network.yaml` / `backend.yaml` (เช่น timeout, CORS) | อัปเดตเฉพาะ resource ที่เกี่ยวข้อง |
| ไฟล์ SQL ใหม่ใน `docs/database/migrations/` (เช่น 007) | Lambda migrate รันเฉพาะไฟล์ที่ยังไม่เคยรัน (จดไว้ในตาราง `schema_migrations`) |

### 5.3 cache ของ build ทำงานอย่างไร

`build.sh` คำนวณ hash ของไฟล์ในโฟลเดอร์ Lambda แต่ละตัว (ไม่รวม `node_modules` และ `*.md`) แล้วเทียบกับรอบก่อนที่เก็บไว้ใน `build/.hash/`
ถ้าตรงกันจะไม่แตะ `build/<ชื่อ>` เลย zip ตอน `package` จึงเหมือนเดิมทุกไบต์ และ CloudFormation ไม่อัปเดต Lambda ตัวนั้น

- แก้ `build.sh` เมื่อไร ทุกตัวจะถูก build ใหม่ (กันกรณีวิธี build เปลี่ยน)
- เครื่องใหม่หรือ clone ใหม่ยังไม่มี cache รอบแรกจะ build และอัปเดตทุกตัว
- ถ้าสงสัยว่า cache ผิด ให้ใช้ `CLEAN=1`

ดูผลได้ที่ Console > CloudFormation > เลือก stack > แท็บ **Events**

**ข้อควรระวัง:** บางการแก้ไข network (เช่น เปลี่ยน subnet, เปลี่ยนรหัส DB) อาจทำให้ CloudFormation ลบแล้วสร้าง resource ใหม่ ซึ่งข้อมูลใน RDS หายได้
อ่านสรุป change ใน Events ก่อนยืนยันเสมอ และสำรองข้อมูลก่อนแก้ส่วน `Db`

## 6. การลบทั้งระบบ

```bash
bash infra/deploy_script/destroy.sh              # ถามให้พิมพ์ DELETE ยืนยัน
bash infra/deploy_script/destroy.sh --yes        # ข้ามคำถาม
bash infra/deploy_script/destroy.sh --artifacts  # ลบ bucket พัก zip ด้วย
```

ลำดับ: ลบ backend -> เคลียร์ bucket หลักฐาน -> ลบ network
**ข้อมูลใน RDS และไฟล์หลักฐานหายถาวร** (ไม่มี snapshot สำรอง)

## 7. วิธีรันสคริปต์แบบต่างๆ

ทุกคำสั่งรันจากรากของโปรเจกต์ ค่าที่ใส่หน้าคำสั่ง (เช่น `DRY_RUN=1`) มีผลเฉพาะคำสั่งนั้น

### สร้างระบบ (`deploy.sh`)

```bash
# สร้างทั้งระบบ
DB_PASSWORD='Abc12345' bash infra/deploy_script/deploy.sh

# สร้างพร้อมผู้ใช้ทดสอบใน Cognito
DB_PASSWORD='Abc12345' SEED_PASSWORD='Claim1234' bash infra/deploy_script/deploy.sh

# กำหนดชื่อผู้ใช้ DB เอง (ทำได้ตอนสร้าง RDS ครั้งแรกเท่านั้น)
DB_USERNAME=claims_admin DB_PASSWORD='Abc12345' bash infra/deploy_script/deploy.sh

# build Lambda ใหม่ทุกตัว ไม่ใช้ cache
CLEAN=1 DB_PASSWORD='Abc12345' bash infra/deploy_script/deploy.sh

# กำหนด origin ของเว็บ (ใช้จริงควรเป็นโดเมน Amplify)
CORS_ORIGIN='https://main.xxxx.amplifyapp.com' DB_PASSWORD='Abc12345' bash infra/deploy_script/deploy.sh

# สร้างอีกชุดแยกจากของเดิม (ชื่อ stack และ Lambda ไม่ชนกัน)
PREFIX=cs361b NET_STACK=cs361b-net BACKEND_STACK=cs361b-backend FUNCTION_PREFIX=GRP05-b- \
  DB_PASSWORD='Abc12345' bash infra/deploy_script/deploy.sh

# บัญชีที่สร้าง IAM role ได้ (ไม่ใช่ Learner Lab): ให้ Lambda Admin ใช้ role แยก
CREATE_ADMIN_ROLE=true DB_PASSWORD='Abc12345' bash infra/deploy_script/deploy.sh
```

### อัปเดตหลังแก้โค้ด (`update.sh`)

```bash
# ดูก่อนว่าจะเปลี่ยนอะไร (ไม่ deploy จริง)
DRY_RUN=1 bash infra/deploy_script/update.sh

# อัปเดต Lambda ที่โค้ดเปลี่ยน + รัน migration ใหม่
bash infra/deploy_script/update.sh

# อัปเดตแต่ไม่รัน migration
SKIP_MIGRATE=1 bash infra/deploy_script/update.sh

# build และอัปเดต Lambda ทุกตัว
CLEAN=1 bash infra/deploy_script/update.sh

# Lambda ที่สร้างผ่าน Console (GRP05-*): อัปโหลดโค้ดตรง ไม่ผ่าน CloudFormation
DIRECT=1 DRY_RUN=1 bash infra/deploy_script/update.sh
DIRECT=1 bash infra/deploy_script/update.sh

# อัปโหลดเฉพาะบางตัว
DIRECT=1 ONLY="ClaimCRUDUser ClaimAdminMasterData" bash infra/deploy_script/update.sh

# อัปโหลดทุกตัวแม้โค้ดไม่เปลี่ยน
DIRECT=1 FORCE=1 bash infra/deploy_script/update.sh
```

### เตรียมโค้ด Lambda อย่างเดียว (`build.sh`)

```bash
# build เฉพาะตัวที่เปลี่ยน (deploy.sh / update.sh เรียกให้เองอยู่แล้ว)
bash infra/deploy_script/build.sh

# ลบ build/ แล้ว build ใหม่ทุกตัว
bash infra/deploy_script/build.sh --clean
```

### ลบระบบ (`destroy.sh`)

```bash
# ลบทั้งระบบ (ถามให้พิมพ์ DELETE ยืนยัน)
bash infra/deploy_script/destroy.sh

# ลบโดยไม่ถาม
bash infra/deploy_script/destroy.sh --yes

# ลบ bucket พัก zip ด้วย
bash infra/deploy_script/destroy.sh --artifacts

# ลบชุดที่ deploy ด้วยชื่ออื่น (ต้องใช้ชื่อเดียวกับตอน deploy)
PREFIX=cs361b NET_STACK=cs361b-net BACKEND_STACK=cs361b-backend bash infra/deploy_script/destroy.sh
```

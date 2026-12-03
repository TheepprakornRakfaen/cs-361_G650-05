# รายงานปัญหา: 3 ธันวาคม 2569

ปัญหาที่พบระหว่างพัฒนาฟีเจอร์ "แอดมินแก้ไขข้อมูลส่วนตัวผู้ใช้" และนำขึ้น AWS (บัญชี Learner Lab, region `us-east-1`)

| # | ปัญหา | ความรุนแรง | สถานะ |
|---|---|---|---|
| 1 | หน้า "ผู้ใช้งานและสิทธิ์" โหลดรายชื่อไม่ได้ (Cognito ปฏิเสธการเรียกผ่าน PrivateLink) | สูง: แอดมินจัดการบัญชีไม่ได้เลย | แก้แล้ว |
| 2 | โค้ด Lambda บน AWS ไม่ตรงกับ repo | กลาง | แก้แล้ว |
| 3 | Migration Lambda ต่อฐานข้อมูลไม่ได้ (RDS ถูกหยุด) | กลาง | แก้แล้ว |
| 4 | Migration checksum ไม่ตรงทุกไฟล์ (CRLF/LF) | กลาง: รัน migration ใหม่ไม่ได้ | แก้ชั่วคราว ต้องแก้ถาวร |

---

## 1. หน้า "ผู้ใช้งานและสิทธิ์" โหลดรายชื่อผู้ใช้ไม่ได้

### อาการ
แท็บ **จัดการระบบและสิทธิ์ → ผู้ใช้งานและสิทธิ์** ไม่แสดงรายชื่อ ขึ้นข้อความ
`โหลดรายชื่อผู้ใช้ไม่สำเร็จ: ข้อมูลบัญชีไม่ถูกต้องตามข้อกำหนดของ Cognito`

ปุ่มสร้างบัญชี แก้ role เปิด/ปิดบัญชี และส่งคำเชิญ ใช้ไม่ได้ทั้งหมด เพราะทุกปุ่มต้องเรียก Cognito

### สาเหตุ
CloudWatch Logs ของ `GRP05-ClaimAdminMasterData` แสดง `InvalidParameterException 400` ทุกครั้งที่เรียก Cognito
(เดิม log บันทึกแค่ชื่อ error จึงเพิ่ม `cause.message` ใน `cognitoRequest()` จนเห็นข้อความจริง):

```
Cognito request failed: InvalidParameterException 400 ListUsersInGroupCommand
PrivateLink access is disabled for the user pool that has ManagedLogin configured.
```

- Lambda `ClaimAdminMasterData` อยู่ใน VPC `vpc-02c62ccacf4e7a9b7` ซึ่งไม่มี NAT Gateway จึงออกอินเทอร์เน็ตไม่ได้
- Lambda จึงเรียก Cognito ผ่าน **VPC Interface Endpoint** `com.amazonaws.us-east-1.cognito-idp` (`vpce-06aea99fe8dee4dde`, เปิด Private DNS)
- แต่ user pool `us-east-1_iLjtFmkLt` มี **Managed Login domain** `us-east-1iljtfmklt` (Managed Login version 2)
- **ข้อจำกัดของ AWS:** user pool ที่ตั้งค่า Managed Login ไว้ จะปิดการเข้าถึงผ่าน PrivateLink ทุก API จึงถูกปฏิเสธ

ทดสอบจากเครื่อง local ด้วย AWS CLI และ SDK เวอร์ชันเดียวกัน (`@aws-sdk/client-cognito-identity-provider@3.1184.0`) แล้วผ่าน เพราะเครื่อง local วิ่งผ่าน public endpoint
ปัญหาจึงเกิดเฉพาะการเรียกจากใน VPC

### ไทม์ไลน์ (จาก CloudTrail, เวลาไทย)
| เวลา | เหตุการณ์ |
|---|---|
| 1 พ.ย. 2569 11:32 | สร้าง user pool พร้อม `CreateUserPoolDomain` และ `CreateManagedLoginBranding` (วิซาร์ดของ Console สร้างให้อัตโนมัติ) |
| 3 ธ.ค. 2569 01:26 | สร้าง VPC endpoint `cognito-idp` |
| 3 ธ.ค. 2569 12:24 | เริ่มพบ error ใน log (05:24 UTC) รวม 172 ครั้งก่อนแก้ |

domain มีอยู่ตั้งแต่สร้าง user pool แต่เพิ่งกลายเป็นปัญหาเมื่อเปลี่ยนให้ Lambda เรียก Cognito ผ่าน VPC endpoint

### วิธีแก้
- ตรวจแล้วว่าเว็บไม่ได้ใช้ Hosted UI หรือ OAuth: `teaching-claim-system/src/aws-config.js` ตั้ง `loginWith: { email: true }` ล็อกอินด้วยอีเมลและรหัสผ่านผ่าน Amplify โดยตรง
- ลบ domain ออกจาก user pool:
  ```bash
  aws cognito-idp delete-user-pool-domain --user-pool-id us-east-1_iLjtFmkLt --domain us-east-1iljtfmklt
  ```
- ผลทดสอบ: `GET /api/admin/users` ตอบ 200 (ผู้ใช้ 7 บัญชี) หน้าเว็บแสดงรายชื่อ และแก้ไขข้อมูลผู้ใช้ได้

### ข้อควรระวัง
- **ห้ามเพิ่ม domain ให้ user pool นี้อีก** ไม่ว่าจะเป็น Hosted UI หรือ Managed Login ตราบใดที่ Lambda ยังเรียก Cognito ผ่าน VPC endpoint
- ถ้าต้องการ Hosted UI ในอนาคต ต้องให้ Lambda ออกทาง NAT Gateway แทน (มีค่าใช้จ่ายประมาณ $0.045/ชม.) และลบ VPC endpoint `cognito-idp`

---

## 2. โค้ด Lambda บน AWS ไม่ตรงกับ repo

### อาการ
เทียบโค้ดที่ดาวน์โหลดจาก AWS (`aws lambda get-function`) กับ branch `development`:

| Lambda | ผล |
|---|---|
| `GRP05-ClaimAdminMasterData` | **ไม่ตรง:** บน AWS ไม่มี `masterData.mjs` และ route settings / terms / compensation-types |
| `GRP05-ClaimCRUDUser` | **ไม่ตรง:** ขาดการแก้ `client?.release()` |
| ClaimWorkflowAPI, ClaimEvidenceAPI, ClaimEvidencePresign, ClaimsPeriodTermCourses, ClaimUserRequest | ตรง |

### สาเหตุ
Lambda ชุด `GRP05-*` สร้างผ่าน Console (ไม่มี CloudFormation stack) ต้องอัปโหลดเองหลัง merge โค้ด จึงมีบางตัวที่ยังไม่ได้อัปโหลด

### วิธีแก้
```bash
DIRECT=1 ONLY="ClaimCRUDUser ClaimAdminMasterData" bash infra/deploy_script/update.sh
```

### ข้อเสนอแนะ
ทุกครั้งที่ merge เข้า `development` ให้รัน `DRY_RUN=1 DIRECT=1 bash infra/deploy_script/update.sh` เพื่อดูว่า Lambda ตัวไหนยังไม่ได้อัปเดต

---

## 3. Migration Lambda ต่อฐานข้อมูลไม่ได้

### อาการ
```
{"errorType":"Error","errorMessage":"connect ETIMEDOUT 172.31.81.164:5432"}
```

### สาเหตุ
RDS `cs361-claims-db` อยู่ในสถานะ **stopped** (Learner Lab หยุด RDS เมื่อ session หมด) ทำให้ API ทุกตัวที่ใช้ฐานข้อมูลใช้งานไม่ได้ด้วย

### วิธีแก้
เปิด RDS จาก Console (หรือ `aws rds start-db-instance --db-instance-identifier cs361-claims-db`) แล้วรอจนสถานะเป็น `available`

---

## 4. Migration checksum ไม่ตรงทุกไฟล์ (CRLF/LF)

### อาการ
`{"action":"status"}` แสดงทุกไฟล์ที่เคยรันแล้ว (001–008) เป็น `"state":"modified"` ถ้าสั่ง `apply` ตัวรันจะหยุดที่
`Migration checksum mismatch: 001_schema.sql` และไม่รันไฟล์ใหม่ (009, 010)

### สาเหตุ
- Migration Lambda เก็บ SHA-256 ของไฟล์ SQL ใน `schema_migrations.checksum`
- ตอนรันครั้งก่อน ไฟล์ใช้ line ending แบบ **LF**
- เครื่อง Windows ที่ตั้ง `core.autocrlf=true` checkout ไฟล์เป็น **CRLF** และ `build.sh` คัดลอกไปทั้งอย่างนั้น checksum จึงไม่ตรง ทั้งที่เนื้อหาเหมือนเดิม

### วิธีแก้ (ชั่วคราว)
แปลงไฟล์ใน `build/migrate/sql/` เป็น LF ก่อน zip (ไม่แก้ไฟล์ใน repo):
```bash
for f in build/migrate/sql/*.sql; do sed -i 's/\r$//' "$f"; done
```
หลังจากนั้น status ตรงทุกไฟล์ และ apply สำเร็จ:
```
{"applied":["009_system_setting.sql","010_app_user_profile.sql"], ...}
```
(ใช้ `"ignoreMissing":["007_instructor_schedule_prefill.sql"]` เพราะไฟล์นี้เคยรันจาก branch อื่นและไม่มีใน repo)

### ข้อเสนอแนะ (แก้ถาวร)
เลือกอย่างใดอย่างหนึ่ง:
1. เพิ่ม `.gitattributes` บังคับให้ไฟล์ SQL เป็น LF เสมอ: `*.sql text eol=lf`
2. ให้ `build.sh` แปลง CRLF เป็น LF ตอนคัดลอกไฟล์ SQL
3. ให้ migrate Lambda ตัด `\r` ก่อนคำนวณ checksum

---

## สรุปการเปลี่ยนแปลงบน AWS วันนี้
| ทรัพยากร | การเปลี่ยนแปลง |
|---|---|
| Lambda `GRP05-ClaimAdminMasterData` | อัปโหลดโค้ดใหม่ (ฟีเจอร์ข้อมูลส่วนตัว และ log ข้อความ error ของ Cognito) |
| Lambda `GRP05-ClaimCRUDUser` | อัปโหลดโค้ดใหม่ (ผู้ใช้บันทึกข้อมูลส่วนตัวได้ 1 ครั้ง) |
| Lambda `GRP05-ClaimMigrate-v7` | อัปโหลดแพ็กเกจที่มี SQL 009 และ 010 (LF) |
| RDS `claims` | รัน migration `009_system_setting.sql` และ `010_app_user_profile.sql` |
| Cognito `us-east-1_iLjtFmkLt` | ลบ Managed Login domain `us-east-1iljtfmklt` |

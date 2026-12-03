# V6-05 — การวิเคราะห์ต้นทุนและการเพิ่มประสิทธิภาพทรัพยากร AWS

## 1. วัตถุประสงค์

ตรวจสอบการใช้ทรัพยากร AWS ของระบบ Teaching Claim System และปรับปรุงการใช้ทรัพยากรที่ไม่จำเป็น เพื่อลดต้นทุนโดยไม่กระทบต่อประสิทธิภาพและความน่าเชื่อถือของระบบ

ทรัพยากรที่ตรวจสอบ ได้แก่ AWS Lambda, Amazon RDS, Amazon S3, API Gateway และ CloudWatch Logs

## 2. ผลการตรวจสอบทรัพยากร

| ทรัพยากร         | การตั้งค่าที่ตรวจสอบ                                | ผลการพิจารณา           |
| ---------------- | --------------------------------------------------- | ---------------------- |
| Lambda           | ส่วนใหญ่ 256 MB / 15 วินาที                         | คงการตั้งค่าเดิม       |
| ClaimWorkflowAPI | 512 MB / 29 วินาที                                  | คงการตั้งค่าเดิม       |
| RDS PostgreSQL   | db.t3.micro / 20 GB / gp2 / Single-AZ               | คงการตั้งค่าเดิม       |
| S3               | Encryption / Block Public Access / Gateway Endpoint | คงการตั้งค่าเดิม       |
| API Gateway      | Regional                                            | คงการตั้งค่าเดิม       |
| CloudWatch Logs  | บาง Log Group ตั้งเป็น Never expire                 | **ปรับเป็น 1 สัปดาห์** |

## 3. การปรับปรุงที่ดำเนินการ

จากการตรวจสอบ CloudWatch Logs พบว่า Log Group ของ Lambda บางรายการตั้งค่าเป็น `Never expire` ทำให้ Log สามารถสะสมต่อเนื่องและอาจเพิ่มค่าใช้จ่ายในการจัดเก็บเมื่อระบบมีการใช้งานเป็นเวลานาน

จึงปรับ Log Group ของ Lambda ที่เกี่ยวข้องกับระบบ 3 รายการ จาก `Never expire` เป็น **1 week**

- `/aws/lambda/GRP05-ClaimAdminMasterData`
- `/aws/lambda/GRP05-ClaimMigrate-v7`
- `/aws/lambda/GRP05-ClaimReview`

หลังการปรับปรุง ตรวจสอบใน AWS CloudWatch แล้วพบว่า Log Group ทั้ง 3 รายการแสดง Retention เป็น **1 week** เรียบร้อยแล้ว

## 4. เหตุผลที่ไม่ลดทรัพยากรอื่น

ยังไม่ลด Memory ของ Lambda หรือขนาด RDS เนื่องจากข้อมูลที่มีอยู่ยังไม่เพียงพอสำหรับยืนยันว่าการลดทรัพยากรจะไม่กระทบต่อประสิทธิภาพของระบบ

โดยเฉพาะการลด Lambda Memory ควรมีข้อมูล Max Memory Used และผลการทดสอบ Before/After ประกอบก่อนตัดสินใจ

สำหรับ RDS ยังไม่พบหลักฐานจากข้อมูล Performance ที่มีว่าจำเป็นต้องลดขนาด Instance หรือ Storage

## 5. ผลลัพธ์

ดำเนินการ Cost Optimization กับ CloudWatch Logs สำเร็จ โดยกำหนด Retention ของ Lambda Log Group ที่เกี่ยวข้องจาก `Never expire` เป็น **1 สัปดาห์**

การปรับปรุงนี้ช่วยควบคุมการสะสมของ Log ในระยะยาว ขณะที่ยังคงมี Log ล่าสุดเพียงพอสำหรับการ Debug และตรวจสอบระบบ

## 6. ข้อจำกัด

ไม่มีการระบุจำนวนเงินที่ประหยัดได้ เนื่องจากไม่มีข้อมูล AWS Billing ที่ผ่านการตรวจสอบสำหรับช่วงเวลาที่ทำการวิเคราะห์

ดังนั้นผลลัพธ์ของ Issue นี้จึงเน้นที่ **การปรับปรุง Configuration เพื่อลดการใช้ทรัพยากรที่ไม่จำเป็น** และการรักษาประสิทธิภาพของระบบ

## 7. หลักฐาน

- ก่อนปรับปรุง: [CloudWatch Retention Before](evidence/cloudwatch-retention-before.png)
- หลังปรับปรุง: [CloudWatch Retention After](evidence/cloudwatch-retention-after.png)

## AWS Cost Summary

- Month-to-date cost: $1.76
- Forecasted cost for current month: $16.02
- Last month's total cost: $7.84
- ค่าใช้จ่ายหลักจากการตรวจสอบมาจาก Amazon Relational Database Service (RDS)
- จากข้อมูลที่มี ยังไม่มีหลักฐานเพียงพอสำหรับการลดขนาด RDS จึงคง Configuration เดิมไว้

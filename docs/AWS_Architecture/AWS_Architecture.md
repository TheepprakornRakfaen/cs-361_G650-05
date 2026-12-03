# AWS Service ที่เกี่ยวข้อง

[สถาปัตยกรรมระบบเบื้องต้น](./CS361.png)

## 1. AWS Amplify - การ Hosting web application

AWS Amplify คือบริการ Hosting แบบ Pay as you go นับตามจำนวน Request และ Build/Deploy สำหรับการพัฒนาและควบคุม web application แบบ Full-stack สามารถสร้างเว็ปไชต์ได้อย่างรวดเร็ว มีระบบจัดการ Storage และ backend ให้อัตโนมัติ รับรองการเชื่อมต่อกับฐานข้อมูล และรองรับ framework เช่น react

เหตุผล : Amplify เป็น Service สามารถเชื่อมกับ Github repository เพื่อทำ CI/CD pipeline ได้โดยไม่ต้องเปลี่ยนแบบ manual โดยตรง เนื่องจาก V1 ยังไม่มีข้อมูลที่ Sensitive และระบบการยื่นยันตัวตนจึงไม่จำที่ต้องใช้ API Gateway และ Cognito

## 2. S3 Bucket

S3 Bucket คือบริการ Storage ในการเก็บไฟล์ Object สำหรับการแสดงผลหน้าเว็ปและไฟล์เอกสารทั้งหมด โดยใน V2 S3 Bucket จะจัดเก็บในส่วนเอกสารที่ User แนบมาให้

## 3. Amazon Lambda

Amazon Lambda คือบริการ Serverless สำหรับการทำงานส่วน compute ซึ่งมีขนาดที่เล็กกว่า โดยจะทำมาใช้ควบคู่กับ RDS ในการ CRUD ฐานข้อมูล และการจัดการไฟล์ใน S3 Bucket

## 4. Amazon Cognito

Amazon Cognito คือบริการสำหรับการยืนยันตัวตนและการยืนยันสิทธิ์โดยที่ไม่จำเป็นต้องเขียนโค้ดเอง มีความปลอดภัยกว่าและ สามารถบริหารจัดการบัญชีผู้ใช้งานได้โดยตรงผ่าน AWS Console

## 5. RDS PostgreSQL

RDS PostgreSQL คือฐานข้อมูลแบบ Relational database สำหรับการเก็บฐานข้อมูลภาคการศึกษา รอบเวลายื่นเบิกและตารางที่มีความสัมพันณ์กัน
เหตุผล : เนื่องจากฐานของมูลที่เกี่ยวข้องกับภาคการศึกษามีตารางที่มีความสัมพันธ์กันซับซ้อน ซึ่ง Relational database สามารถจัดการได้ดีกว่า Non-relational database

## 6. Amazon API Gateway

Amazon API Gateway คือบริการสร้าง API สำหรับการเข้าถึงทรัพยากรที่สำคัญ เช่น ฐานข้อมูลที่ผู้ใช้งานยื่นใบคำร้อง

# Final Architecture & System Integration

ใน Final Version ระบบมีการเชื่อมต่อ Component หลักให้สอดคล้องกับ Implementation จริง ดังนี้

**User → AWS Amplify → Amazon Cognito → API Gateway → AWS Lambda → RDS PostgreSQL / S3**

## 7. Final System Architecture

Component หลักของระบบประกอบด้วย

- **AWS Amplify** — Hosting และ Deploy Frontend
- **Amazon Cognito** — Authentication และ Authorization
- **Amazon API Gateway** — รับ API Request จาก Frontend และส่งต่อไปยัง Lambda
- **AWS Lambda** — ประมวลผล Backend และ Business Logic
- **RDS PostgreSQL** — จัดเก็บข้อมูลหลักของระบบ
- **S3 Bucket** — จัดเก็บไฟล์หลักฐานของคำร้อง

Architecture Diagram สามารถดูได้จาก [CS361.png](./CS361.png)

## 8. Authentication และ Integration Flow

ผู้ใช้ Login ผ่าน Amazon Cognito และใช้ Token ในการเรียก API ผ่าน API Gateway จากนั้น API Gateway ส่ง Request ไปยัง Lambda เพื่อประมวลผลและเชื่อมต่อกับ RDS PostgreSQL หรือ S3 ตามการทำงานของแต่ละ Function

## 9. Workflow และ Data Flow

Workflow หลักครอบคลุมการสร้างและส่งคำร้อง การตรวจสอบ การอนุมัติ การปฏิเสธ และการส่งกลับเพื่อแก้ไข

รายละเอียด Data Flow สามารถดูได้จาก [Claim User Flow](../DataFlow/claim_user_flow.svg)

## 10. Network Integration

Lambda และ RDS เชื่อมต่อกันผ่าน VPC ตาม Network Architecture ที่กำหนด โดย RDS ไม่เปิดให้เข้าถึงโดยตรงจากภายนอก

รายละเอียดเพิ่มเติมดูได้จาก [VPC Architecture](./VPC.md)

## 11. Final Verification

ตรวจสอบให้ Architecture, Data Flow และ Implementation สอดคล้องกัน โดยครอบคลุม Frontend, Authentication, API Gateway, Lambda, RDS, S3 และ VPC และไม่มี Component หลักที่ระบุไว้แต่ไม่ได้ใช้งานจริงใน Final Version

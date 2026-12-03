# ADR-001: Compute ใช้ AWS Lambda

- สถานะ: Accepted (V2)

## บริบท
ระบบถูกใช้หนักช่วงปิดรอบเบิกรายเดือน (วันที่ 1–10) นอกนั้นใช้น้อย ทีมไม่มีคนดูแลเซิร์ฟเวอร์ และใช้ AWS Academy Learner Lab

## ทางเลือก
- EC2: ต้องดูแล OS/patch และจ่ายตลอดเวลาแม้ไม่มีคนใช้
- ECS/Fargate: ต้องจัดการ container และ load balancer เพิ่ม
- Lambda: จ่ายตามการเรียกใช้ scale อัตโนมัติ

## การตัดสินใจ
ใช้ Lambda (Node.js) 7 ฟังก์ชันแยกตามกลุ่มงาน อยู่ใน VPC เดียวกับ RDS

## ผลที่ตามมา
- ไม่ต้องดูแลเครื่อง จ่ายตามใช้
- มี cold start และต้องจัดการ DB connection เอง ใน V6 ใช้ pool ซ้ำข้าม invocation (`max: 1`, `idleTimeoutMillis`)
- หลักฐาน: `infra/backend.yaml`, `docs/performance/SCALABILITY_REPORT.md` (20 VU, throttle 0)

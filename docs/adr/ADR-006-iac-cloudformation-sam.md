# ADR-006: IaC ใช้ CloudFormation/SAM และ deploy ด้วย GitHub Actions

- สถานะ: Accepted (V5)

## บริบท
ต้องสร้างและ deploy ระบบซ้ำได้ใน Learner Lab ซึ่ง credentials หมดอายุทุก session และสร้าง IAM role ใหม่ไม่ได้

## ทางเลือก
- Terraform: ต้องจัดการ state file เอง
- CloudFormation + SAM: ใช้ได้ทันทีใน Learner Lab, state อยู่ใน stack
- Amplify auto-build: ง่ายแต่ควบคุมขั้นตอนตรวจและ smoke test ได้น้อย

## การตัดสินใจ
ใช้ `infra/network.yaml` และ `infra/backend.yaml` (SAM) พร้อม `deploy.sh` / `update.sh` / `destroy.sh` และ migration runner ใน Lambda ส่วน frontend/backend deploy ผ่าน GitHub Actions

## ผลที่ตามมา
- สร้างระบบใหม่ได้ด้วยสคริปต์เดียว, migration รันซ้ำแล้วข้ามไฟล์ที่รันแล้ว
- IAM role (LabRole), ค่า `VITE_*` ของ Amplify และ GitHub Secrets ยังตั้งด้วยมือ
- หลักฐาน: `infra/README.md`, `docs/V5_Frontend_CI_CD.md`, GitHub Actions runs

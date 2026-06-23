import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 9 * * *",
  async run() {
    console.log("daily-transaction-scan queued", new Date().toISOString());
  },
});

import { z } from "zod";

function isIanaTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return value.includes("/") || value === "UTC";
  } catch {
    return false;
  }
}

export const profileTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isIanaTimezone, "Use a valid IANA timezone");

export const profileSettingsSchema = z.object({
  timezone: profileTimezoneSchema.nullable(),
});

export const updateProfileSettingsSchema = z
  .object({ timezone: profileTimezoneSchema })
  .strict();

export type ProfileSettings = z.infer<typeof profileSettingsSchema>;
export type UpdateProfileSettings = z.infer<typeof updateProfileSettingsSchema>;

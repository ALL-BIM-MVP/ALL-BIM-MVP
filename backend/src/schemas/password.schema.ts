import z from "zod";
import { NewPasswordSchema } from "./auth.schema.js";

const PasswordVerificationCodeSchema = z.string().regex(/^\d{6}$/);

export const RequestPasswordResetSchema = z.object({
    email: z.email().max(256),
});

export const ConfirmPasswordResetSchema = z.object({
    email: z.email().max(256),
    code: PasswordVerificationCodeSchema,
    new_password: NewPasswordSchema,
}).strict();

export const RequestPasswordChangeSchema = z.object({
    current_password: z.string().min(1),
}).strict();

export const ConfirmPasswordChangeSchema = z.object({
    code: PasswordVerificationCodeSchema,
    new_password: NewPasswordSchema,
}).strict();

export type RequestPasswordReset = z.infer<typeof RequestPasswordResetSchema>;
export type ConfirmPasswordReset = z.infer<typeof ConfirmPasswordResetSchema>;
export type RequestPasswordChange = z.infer<typeof RequestPasswordChangeSchema>;
export type ConfirmPasswordChange = z.infer<typeof ConfirmPasswordChangeSchema>;

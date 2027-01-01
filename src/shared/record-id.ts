import { z } from "zod";

export const RECORD_ID = /^[a-f\d]{24}$/iu;

export const recordId = z.string().regex(RECORD_ID);

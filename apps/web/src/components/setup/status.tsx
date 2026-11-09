import type { RequestState } from "./types";

export function Status({
  state,
  text,
}: Readonly<{ state: RequestState; text: string | null }>) {
  if (!text) {
    return null;
  }

  return (
    <p
      role={state === "error" ? "alert" : "status"}
      className={
        state === "error"
          ? "mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          : "mt-4 rounded-md bg-muted p-3 text-sm text-muted-foreground"
      }
    >
      {text}
    </p>
  );
}

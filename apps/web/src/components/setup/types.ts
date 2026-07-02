export type AuthMode = "sign-in" | "sign-up";
export type RequestState = "idle" | "loading" | "success" | "error";

export type AuthSession = {
  access_token: string;
  user: {
    email?: string | null;
    id: string;
  };
};

export type AuthSessionResult = {
  data: {
    session: AuthSession | null;
  };
};

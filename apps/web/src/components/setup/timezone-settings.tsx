import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { updateProfileTimezone } from "@/lib/api";
import { profileQueryOptions, setupQueryKeys } from "@/lib/setup-queries";
import { Status } from "./status";
import type { AuthSession } from "./types";
import { detectDeviceTimezone, getErrorMessage } from "./utils";

export function TimezoneSettings({
  session,
}: Readonly<{ session: AuthSession }>) {
  const queryClient = useQueryClient();
  const attemptedDeviceSave = useRef(false);
  const detectedAndSaved = useRef("");
  const [deviceTimezone] = useState(detectDeviceTimezone);
  const [timezoneDraft, setTimezoneDraft] = useState<string | null>(null);
  const {
    data: profile,
    error: profileError,
    isPending: profileIsPending,
    isSuccess: profileIsSuccess,
  } = useQuery(profileQueryOptions(session.user.id, session.access_token));
  const updateTimezone = useMutation({
    mutationFn: (nextTimezone: string) =>
      updateProfileTimezone(session.access_token, nextTimezone),
    onSuccess: (profile, requestedTimezone) => {
      queryClient.setQueryData(
        setupQueryKeys.profile(session.user.id),
        profile,
      );
      setTimezoneDraft(profile.timezone ?? requestedTimezone);
    },
  });
  const saveTimezone = updateTimezone.mutate;
  const profileTimezone = profile?.timezone;
  const timezone = timezoneDraft ?? profileTimezone ?? deviceTimezone;

  useEffect(() => {
    if (!profile || profileTimezone || !deviceTimezone) return;
    if (attemptedDeviceSave.current) return;
    attemptedDeviceSave.current = true;
    detectedAndSaved.current = deviceTimezone;
    saveTimezone(deviceTimezone, {
      onError: () => {
        detectedAndSaved.current = "";
      },
    });
  }, [deviceTimezone, profile, profileTimezone, saveTimezone]);

  const error = profileError ?? updateTimezone.error;
  const state =
    profileIsPending || updateTimezone.isPending
      ? "loading"
      : error
        ? "error"
        : profileIsSuccess || updateTimezone.isSuccess
          ? "success"
          : "idle";
  const message = getTimezoneMessage({
    detectedTimezone: detectedAndSaved.current,
    deviceTimezone,
    error,
    profileTimezone,
    updateIsPending: updateTimezone.isPending,
    updateIsSuccess: updateTimezone.isSuccess,
  });

  return (
    <div className="space-y-3 border-t border-border pt-5">
      <h2 className="text-lg font-medium">Profile</h2>
      <label className="block text-sm font-medium" htmlFor="timezone">
        Timezone
      </label>
      <input
        className="h-10 w-full rounded-md border border-border px-3"
        id="timezone"
        onChange={(event) => setTimezoneDraft(event.target.value)}
        placeholder="America/Los_Angeles"
        spellCheck={false}
        value={timezone}
      />
      {deviceTimezone ? (
        <p className="text-sm text-muted-foreground">
          Device timezone: {deviceTimezone}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={state === "loading" || !timezone}
          onClick={() => updateTimezone.mutate(timezone)}
          type="button"
          variant="secondary"
        >
          Save timezone
        </Button>
        {deviceTimezone && deviceTimezone !== timezone ? (
          <Button
            disabled={state === "loading"}
            onClick={() => {
              setTimezoneDraft(deviceTimezone);
              updateTimezone.mutate(deviceTimezone);
            }}
            type="button"
            variant="ghost"
          >
            Use device timezone
          </Button>
        ) : null}
      </div>
      <Status state={state} text={message} />
    </div>
  );
}

function getTimezoneMessage(input: {
  detectedTimezone: string;
  deviceTimezone: string;
  error: Error | null;
  profileTimezone: string | null | undefined;
  updateIsPending: boolean;
  updateIsSuccess: boolean;
}) {
  if (input.error) return getErrorMessage(input.error);
  if (input.updateIsPending) return "Saving timezone...";
  if (
    input.updateIsSuccess &&
    input.profileTimezone === input.detectedTimezone
  ) {
    return `Detected and saved ${input.profileTimezone}.`;
  }
  if (input.updateIsSuccess && input.profileTimezone) {
    return `Using ${input.profileTimezone}.`;
  }
  if (input.profileTimezone)
    return "Timezone controls local dates in Telegram.";
  if (!input.deviceTimezone) {
    return "Enter an IANA timezone such as America/Los_Angeles.";
  }
  return null;
}

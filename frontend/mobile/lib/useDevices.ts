import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/components/ui/Toast";
import { ApiError, PAIRING_CODE_LENGTH, devicesApi, type PairedDevice } from "@/lib/api";
import { haptic } from "@/lib/haptics";

export const DEVICES_KEY = ["devices"] as const;

/**
 * The user's paired PCs. `live` refreshes every few seconds, so a PC that was just paired
 * flips to "Online" on its own once the desktop agent connects.
 */
export function useDevices({ live = false }: { live?: boolean } = {}) {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: devicesApi.list,
    refetchInterval: live ? 4000 : 60_000,
  });
}

/** "abcd12" -> "ABCD-12": letters and digits only, a dash after the first four. */
export function formatPairingCode(input: string) {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, PAIRING_CODE_LENGTH);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

export function isCompletePairingCode(code: string) {
  return code.replace("-", "").length === PAIRING_CODE_LENGTH;
}

export function usePairDevice({ onPaired }: { onPaired?: () => void } = {}) {
  const toast = useToast();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (code: string) => devicesApi.pair(code),
    onSuccess: () => {
      haptic.success();
      toast("Paired. Your PC will connect in a few seconds.", "success");
      void queryClient.invalidateQueries({ queryKey: DEVICES_KEY });
      onPaired?.();
    },
    onError: (e: any) => {
      haptic.error();
      // 404: wrong code, already used, or older than 10 minutes
      if (e instanceof ApiError && e.status === 404) {
        toast("That code didn't work. Check the code on your PC; it changes every 10 minutes.", "error");
      } else {
        toast(e?.message ?? "Couldn't pair. Try again.", "error");
      }
    },
  });
}

/** Unpairs a PC. The row disappears right away, and comes back if the server refuses. */
export function useUnpairDevice() {
  const toast = useToast();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (device: PairedDevice) => devicesApi.unpair(device.id),
    onMutate: async (device) => {
      await queryClient.cancelQueries({ queryKey: DEVICES_KEY });
      const before = queryClient.getQueryData<PairedDevice[]>(DEVICES_KEY);
      queryClient.setQueryData<PairedDevice[]>(DEVICES_KEY, (list) => list?.filter((d) => d.id !== device.id));
      return { before };
    },
    onSuccess: (_data, device) => {
      haptic.success();
      toast(`Unpaired ${device.name}`, "success");
    },
    onError: (e: any, device, ctx) => {
      // 404: it's already gone, so keep it removed
      if (e instanceof ApiError && e.status === 404) return;
      if (ctx?.before) queryClient.setQueryData(DEVICES_KEY, ctx.before);
      haptic.error();
      toast(e?.message ?? `Couldn't unpair ${device.name}`, "error");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: DEVICES_KEY }),
  });
}

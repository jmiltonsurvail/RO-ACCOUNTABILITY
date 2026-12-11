"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { updateRentalCarAction, type ActionState } from "@/app/advisor/actions";

export function RentalCarToggle({ roNumber, hasRentalCar }: {
  roNumber: number;
  hasRentalCar: boolean;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<ActionState, FormData>(updateRentalCarAction, {});
  useEffect(() => {
    if (state.saved) router.refresh();
  }, [state, router]);

  return (
    <form action={action} onClick={(event) => event.stopPropagation()}>
      <input type="hidden" name="roNumber" value={roNumber} />
      <input type="hidden" name="hasRentalCar" value={hasRentalCar ? "false" : "true"} />
      <button
        className="rounded-md border border-zinc-300 px-3 py-2 text-xs font-semibold text-zinc-800 transition hover:border-zinc-900 disabled:opacity-50"
        type="submit"
        disabled={pending}
        aria-label={`${hasRentalCar ? "Remove" : "Add"} rental car ${hasRentalCar ? "from" : "to"} RO ${roNumber}`}
      >
        {pending ? "Saving..." : hasRentalCar ? "Remove Rental Car" : "Add Rental Car"}
      </button>
      {state.error ? <p role="alert" className="mt-1 text-xs text-rose-600">{state.error}</p> : null}
      <span role="status" className="sr-only">{state.success}</span>
    </form>
  );
}

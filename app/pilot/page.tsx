"use client";

import { AdminPortalAccessHub } from "@/components/AdminPortalAccessHub";
import { PilotAuthGate } from "@/components/PilotAuthGate";
import { PolicyAcceptanceGate } from "@/components/PolicyAcceptanceGate";

export default function PilotPage() {
  return (
    <PilotAuthGate>
      {(session) => (
        <PolicyAcceptanceGate key={session.user.id} session={session}>
          <AdminPortalAccessHub session={session} />
        </PolicyAcceptanceGate>
      )}
    </PilotAuthGate>
  );
}

"use client";

import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { SubscriptionPanel } from "@/components/admin/SubscriptionPanel";
import { cardClass } from "@/components/admin/ui";

export default function SuscripcionPage() {
  const { tenantId, tenant } = useTenant();
  const { claims } = useAuth();
  const isOwner = claims?.role === "tenant_owner" || claims?.role === "superadmin";

  return (
    <div className="flex max-w-[760px] flex-col">
      <PageHeader
        title="Suscripción"
        description="Tu plan de YouArePilates: paga por transferencia y sube tu comprobante aquí."
      />
      {isOwner ? (
        <SubscriptionPanel tenantId={tenantId} tenantName={tenant.name} />
      ) : (
        <p className={`${cardClass} p-5 text-sm text-ink-soft`}>
          Solo el dueño del estudio puede ver y pagar la suscripción.
        </p>
      )}
    </div>
  );
}

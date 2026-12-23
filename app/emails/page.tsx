import React, { Suspense } from "react";
import { CompanyEmailsClient } from "@/components/admin/CompanyEmailsClient";

export default function CompanyEmailsPage() {
  return (
    <Suspense
      fallback={
        <div className="clay-surface rounded-[26px] p-8 text-center text-xs font-semibold text-[#879a93]">
          Loading Company Emails...
        </div>
      }
    >
      <CompanyEmailsClient />
    </Suspense>
  );
}

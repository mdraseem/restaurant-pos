import Link from "next/link";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Card } from "@/components/ui/card";

export default function SyncSettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs />
      <Card className="flex flex-col gap-4 p-6">
        <h1 className="text-base font-medium">Database synchronization unavailable</h1>
        <p className="text-sm text-muted-foreground">
          This Kitchnlive installation operates in standalone mode using a local restaurant
          database. Central database synchronization is not available in this deployment.
        </p>
        <Link href="/settings" className="text-sm text-primary underline">
          Back to Settings
        </Link>
      </Card>
    </div>
  );
}

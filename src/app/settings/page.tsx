import { SettingsForm } from "@/components/SettingsForm";
import { BackupPanel } from "@/components/BackupPanel";

export const metadata = { title: "Settings · Embedded Dev AI" };

export default function SettingsPage() {
  return (
    <div className="page narrow">
      <h1>Settings</h1>
      <BackupPanel />
      <SettingsForm />
    </div>
  );
}

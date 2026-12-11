import { SettingsForm } from "@/components/SettingsForm";

export const metadata = { title: "Settings · Embedded Dev AI" };

export default function SettingsPage() {
  return (
    <div className="page narrow">
      <h1>Settings</h1>
      <SettingsForm />
    </div>
  );
}

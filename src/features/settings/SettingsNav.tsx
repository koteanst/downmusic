import { Icon } from "../../app/Signal";

const tabs = [
  ["spotify", "Spotify", "Аккаунт и плейлисты"],
  ["jamendo", "Jamendo", "Каталог и качество"],
  ["journal", "Журнал", "События и ошибки"],
] as const;
export type SettingsTab = (typeof tabs)[number][0];
export function SettingsNav({
  tab,
  onChange,
  disabled,
}: {
  tab: SettingsTab;
  onChange: (id: SettingsTab) => void;
  disabled: boolean;
}) {
  return (
    <nav className="settings-tabs" aria-label="Настройки">
      {tabs.map(([id, name, description]) => (
        <button key={id} aria-pressed={tab === id} disabled={disabled} onClick={() => onChange(id)}>
          <Icon id={id} />
          <span>
            {name}
            <small>{description}</small>
          </span>
        </button>
      ))}
    </nav>
  );
}

import React from 'react';
import { TeamNumber, WeaponName } from 'csdm/common/types/counter-strike';
import type { ReplayScore } from 'csdm/common/pov';
import type { PlayerState } from 'csdm/common/types/player-state';
import { gameIcon } from './game-icons';
import { EliminationIcon, utilityColor } from './replay-glyphs';
import { usePovLabel } from './use-pov-label';
import { StudioIcon } from './studio-controls';
import { playerKit } from './player-kit';

const money = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

type GearLabel = { label: Parameters<ReturnType<typeof usePovLabel>>[0]; tint?: string };
const gear = new Map<string, GearLabel>([
  [WeaponName.Helmet, { label: 'vestHelmet' }],
  [WeaponName.Kevlar, { label: 'vest' }],
  [WeaponName.DefuseKit, { label: 'defuseKit' }],
  [WeaponName.Bomb, { label: 'c4' }],
  [WeaponName.Flashbang, { label: 'flashbang', tint: utilityColor.flash }],
  [WeaponName.HEGrenade, { label: 'heGrenade', tint: utilityColor.frag }],
  [WeaponName.Smoke, { label: 'smokeGrenade', tint: utilityColor.smoke }],
  [WeaponName.Decoy, { label: 'decoyGrenade', tint: utilityColor.decoy }],
  [WeaponName.Molotov, { label: 'molotov', tint: utilityColor.fire }],
  [WeaponName.Incendiary, { label: 'incendiary', tint: utilityColor.fire }],
]);
function Item({ name, active, armor }: { name?: string; active?: boolean; armor?: number }) {
  const l = usePovLabel();
  if (!name) return null;
  const src = gameIcon(name);
  if (!src) return null;
  const item = gear.get(name);
  const label = item ? l(item.label) : name;
  const tip = armor === undefined ? label : label + ' · ' + armor;
  if (item?.tint) {
    return (
      <span
        role="img"
        data-gear={name}
        data-held={active}
        data-tip={tip}
        aria-label={tip}
        style={{ background: item.tint, mask: 'url("' + src + '") center / contain no-repeat' }}
      />
    );
  }
  return <img data-gear={name} data-held={active} data-tip={tip} src={src} alt={tip} draggable={false} />;
}

type Member = { state: PlayerState; score?: ReplayScore; number: number; id: string; selectable: boolean };
type EntryProps = Member & {
  selected: boolean;
  shooting: boolean;
  hovered: boolean;
  hover: (id: string) => void;
  choose: (id: string) => void;
};
const PlayerRow = React.memo(function PlayerRow({
  state: s,
  score,
  number,
  id,
  selectable,
  selected,
  shooting,
  hovered,
  hover,
  choose,
}: EntryProps) {
  const l = usePovLabel();
  const kit = playerKit(s);
  const moneyText = '$' + money.format(s.money);
  return (
    <button
      type="button"
      disabled={!selectable}
      aria-pressed={selected}
      data-alive={s.isAlive}
      data-shooting={s.isAlive && shooting}
      data-hover={hovered}
      data-low={s.isAlive && s.health <= 25}
      onPointerEnter={() => hover(id)}
      onPointerLeave={() => hover('')}
      onClick={() => choose(id)}
    >
      <span data-callout="">{number}</span>
      <span data-player-name="" data-tip="" className="truncate">
        {s.playerName}
      </span>
      {s.isAlive ? (
        <time aria-label={l('health') + ' ' + s.health}>{s.health}</time>
      ) : (
        <span data-dead="" aria-label={l('died')}>
          <EliminationIcon death={true} size={14} />
        </span>
      )}
      <span data-cash="">{moneyText}</span>
      <span data-stats="">
        <b aria-label={l('kills') + ' ' + (score?.kills ?? '—')}>{score?.kills ?? '—'}</b>
        <b aria-label={l('deaths') + ' ' + (score?.deaths ?? '—')}>{score?.deaths ?? '—'}</b>
        <b
          data-tip={score && l('adr') + ' · ' + score.adr.toFixed(2)}
          aria-label={l('adr') + ' ' + (score?.adr ?? '—')}
        >
          {score ? Math.round(score.adr) : '—'}
        </b>
      </span>
      {s.isAlive && (
        <span data-kit="">
          <span data-protection="">
            <Item name={kit.armor} armor={s.armor} />
          </span>
          <span data-slot="main">
            <Item name={kit.main} active={s.activeWeaponName === kit.main} />
          </span>
          <span data-slot="sidearm">
            <Item name={kit.sidearm} active={s.activeWeaponName === kit.sidearm} />
          </span>
          {kit.other && (
            <span data-slot="other">
              <Item name={kit.other} active={s.activeWeaponName === kit.other} />
            </span>
          )}
          <span data-loadout="">
            <span data-object={kit.special === WeaponName.Bomb ? 'bomb' : 'kit'}>
              <Item name={kit.special} />
            </span>
            {kit.grenades.map((name, i) => (
              <Item key={i} name={name} active={name === s.activeWeaponName && kit.grenades.indexOf(name) === i} />
            ))}
          </span>
        </span>
      )}
    </button>
  );
});
type RosterProps = {
  teams: readonly TeamNumber[];
  members: Member[];
  player: string;
  hovered: string;
  pulses: Map<string, number>;
  hover: (id: string) => void;
  choose: (id: string) => void;
};
export function PlayerRoster({ teams, members, player, hovered, pulses, hover, choose }: RosterProps) {
  const l = usePovLabel();
  return (
    <div data-roster="" aria-label={l('switchView')}>
      {teams.map((side) => {
        const team = members.filter((p) => p.state.side === side),
          ct = side === TeamNumber.CT;
        return (
          <section key={side} data-team={ct ? 'ct' : 't'}>
            <header>
              <h2 className="flex items-center gap-8">
                <StudioIcon name={ct ? 'defense' : 'attack'} size={21} />
                {l(ct ? 'ct' : 't')}
              </h2>
              <span data-survival="" data-tip={l('alive')} aria-label={l('alive')}>
                <b>{team.filter((p) => p.state.isAlive).length}</b> / {team.length}
              </span>
              <span data-stats="">
                <span data-tip={l('kills')} aria-label={l('kills')}>
                  <EliminationIcon size={14} />
                </span>
                <span data-tip={l('deaths')} aria-label={l('deaths')}>
                  <EliminationIcon death={true} size={14} />
                </span>
                <span data-tip={l('adr')} aria-label={l('adr')}>
                  {l('adrShort')}
                </span>
              </span>
            </header>
            {team.map((member) => (
              <PlayerRow
                key={member.number}
                {...member}
                selected={player === member.id}
                shooting={pulses.has(member.id)}
                hovered={member.id === hovered}
                hover={hover}
                choose={choose}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

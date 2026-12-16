import React from 'react';
import { TeamNumber, WeaponName } from 'csdm/common/types/counter-strike';
import type { ReplayScore } from 'csdm/common/pov';
import type { PlayerState } from 'csdm/common/types/player-state';
import { gameIcon } from './game-icons';
import { EliminationIcon, GameGlyph, utilityColor } from './replay-glyphs';
import { usePovLabel } from './use-pov-label';
import { ReplayTools, StudioIcon } from './studio-controls';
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
function Item({ name, active, armor, main }: { name?: string; active?: boolean; armor?: number; main?: boolean }) {
  const l = usePovLabel();
  if (!name) return null;
  const src = gameIcon(name);
  if (!src) return null;
  const item = gear.get(name);
  const label = item ? l(item.label) : name;
  const tip = armor === undefined ? label : label + ' · ' + armor;
  if (main || item?.tint) {
    return (
      <span
        role="img"
        data-gear={name}
        data-held={active}
        data-tip={tip}
        aria-label={tip}
        style={{ backgroundColor: item?.tint, maskImage: 'url("' + src + '")' }}
      />
    );
  }
  return <img data-gear={name} data-held={active} data-tip={tip} src={src} alt={tip} draggable={false} />;
}

type Member = {
  state: PlayerState;
  fadingHealth?: number;
  blind: number;
  score?: ReplayScore;
  number: number;
  id: string;
  selectable: boolean;
};
type EntryProps = Member & {
  selected: boolean;
  shooting: boolean;
  hovered: boolean;
  hover: (id: string) => void;
  choose: (id: string) => void;
};
const PlayerRow = React.memo(function PlayerRow({
  state: s,
  fadingHealth = 0,
  blind,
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
  const health = s.isAlive ? Math.max(0, Math.min(100, s.health)) : 0;
  const lost = Math.min(100 - health, fadingHealth);
  const moneyText = '$' + money.format(s.money);
  const primary = kit.main ?? kit.sidearm;
  const secondary = kit.main && kit.sidearm;
  const kills = score?.kills ?? '—';
  const deaths = score?.deaths ?? '—';
  return (
    <button
      type="button"
      disabled={!selectable}
      aria-pressed={selected}
      data-alive={s.isAlive}
      data-hit={lost > 0}
      style={{ '--health': health + '%', '--lost': lost + '%' } as React.CSSProperties}
      data-shooting={s.isAlive && shooting}
      data-hover={hovered}
      data-low={s.isAlive && s.health <= 25}
      onPointerEnter={() => hover(id)}
      onPointerLeave={() => hover('')}
      onClick={() => choose(id)}
    >
      <span data-health-track="" aria-hidden="true">
        <span data-health-fill="" />
      </span>
      <span data-identity="">
        {s.isAlive ? (
          <span data-health="" aria-label={l('health') + ' ' + s.health}>
            {s.health}
          </span>
        ) : (
          <span data-dead="" aria-label={l('died')}>
            <EliminationIcon death={true} size={15} />
          </span>
        )}
        <span data-nameplate="">
          <span data-player-name="" data-tip="" className="truncate">
            {s.playerName}
          </span>
          {blind > 0 && (
            <span data-blind="" role="img" aria-label={l('blinded')} data-tip={l('blinded')} style={{ opacity: blind }}>
              <GameGlyph name="blind" size={16} />
            </span>
          )}
        </span>
        {s.isAlive && primary && (
          <span data-slot="main">
            <Item name={primary} active={s.activeWeaponName === primary} main={true} />
          </span>
        )}
      </span>
      <span data-equipment="">
        <span data-stats="">
          <b data-tip={l('kills')} aria-label={l('kills') + ' ' + kills}>
            <EliminationIcon size={14} />
            {kills}
          </b>
          <b data-tip={l('deaths')} aria-label={l('deaths') + ' ' + deaths}>
            <EliminationIcon death={true} size={13} />
            {deaths}
          </b>
        </span>
        {s.isAlive && (
          <span data-kit="">
            {secondary && (
              <span data-slot="sidearm">
                <Item name={secondary} active={s.activeWeaponName === secondary} />
              </span>
            )}
            {kit.other && (
              <span data-slot="other">
                <Item name={kit.other} active={s.activeWeaponName === kit.other} />
              </span>
            )}
            {kit.grenades.length > 0 && (
              <span data-loadout="">
                {kit.grenades.map((name, i) => (
                  <Item key={i} name={name} active={name === s.activeWeaponName && kit.grenades.indexOf(name) === i} />
                ))}
              </span>
            )}
            {kit.special && (
              <span data-object={kit.special === WeaponName.Bomb ? 'bomb' : 'kit'}>
                <Item name={kit.special} />
              </span>
            )}
          </span>
        )}
      </span>
      <span data-economy="">
        {s.isAlive && kit.armor && (
          <span data-protection="">
            <Item name={kit.armor} armor={s.armor} />
          </span>
        )}
        <span data-cash="">{moneyText}</span>
        <span
          data-adr=""
          data-tip={score && l('adr') + ' · ' + score.adr.toFixed(2)}
          aria-label={l('adr') + ' ' + (score?.adr ?? '—')}
        >
          <span>{l('adrShort')}</span>
          <b>{score ? Math.round(score.adr) : '—'}</b>
        </span>
        <span data-callout="">{number}</span>
      </span>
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
  const tools = React.useContext(ReplayTools);
  return (
    <>
      <div data-player-navigation="" className="drag">
        {tools.home}
        {tools.player}
      </div>
      {teams.map((side, index) => {
        const team = members.filter((p) => p.state.side === side),
          ct = side === TeamNumber.CT;
        const bank = index === 0 ? 'home' : 'away';
        return (
          <section
            key={bank}
            data-roster={bank}
            data-team={ct ? 'ct' : 't'}
            aria-label={l(ct ? 'ct' : 't') + ' · ' + l('switchView')}
          >
            <header>
              <h2 className="flex items-center gap-8">
                <StudioIcon name={ct ? 'defense' : 'attack'} size={21} />
                <span>{l(ct ? 'ct' : 't')}</span>
              </h2>
              <span data-survival="" data-tip={l('alive')} aria-label={l('alive')}>
                <b>{team.filter((p) => p.state.isAlive).length}</b> / {team.length}
              </span>
            </header>
            <div data-lineup="">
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
            </div>
          </section>
        );
      })}
    </>
  );
}

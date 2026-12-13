// The room's players with their game wins, shown in the lobby and on the game
// vote. The host can remove someone from here; the server also moves the room to
// a new code, so the confirmation says so.
export default function PlayerList({ players, room, me, send }) {
  const isHost = room.hostId === me?.id;

  const remove = (player) => {
    if (!window.confirm(`Remove ${player.name}? The room gets a new code, so they can't come straight back.`)) return;
    send({ type: "kick", id: player.id });
  };

  return (
    <div className="players">
      {players.map((player) => (
        <div key={player.id} className="player">
          <span className="swatch" style={{ background: player.color }} />
          <span translate="no">{player.name}</span>
          <span>{`${room.gameWins?.[player.id] || 0} games won`}</span>
          {room.hostId === player.id ? <span role="img" aria-label="Host">★</span> : null}
          {isHost && player.id !== me.id ? (
            <button type="button" className="kick-btn" aria-label={`Remove ${player.name}`} onClick={() => remove(player)}>
              Remove
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

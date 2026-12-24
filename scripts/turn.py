#!/usr/bin/env python3
"""Takes turns on this computer, so parallel checkouts never overload it or share a test phone.

  python3 scripts/turn.py mac -- npm run verify            builds, browser runs and full unit tests
  python3 scripts/turn.py phone -- npm run phone -- ...     anything that touches the Android test phone
  python3 scripts/turn.py mac,phone -- <command>            needs both
  python3 scripts/turn.py status                            who is running and who is waiting
  python3 scripts/turn.py memory                            fails when the computer is nearly out of memory
  --first       a release check: goes ahead of ordinary runs, and nothing new starts beside it
  --short       done within three minutes, or stopped: goes ahead of ordinary runs
  --background  long work nobody is waiting for: runs only while no other run wants the lane

A job in several parts can give each its own turn, so short runs slip in between: set CS_TURN_PLACE to the
nanosecond it first asked, and every part keeps that place in the queue.

Otherwise first come, first served in each lane. Two mac runs overlap when memory and processor are both idle enough. A background run is paused, not stopped, when someone else needs
its lane, and carries on afterwards. Held up for three hours, it gets ten minutes that nobody can interrupt. The two lanes run side by side while memory allows, and one checkout
never runs two things at once. When memory is nearly full, only one run goes at a time, except that a release check
never waits for that. Output goes to a log and only its end is printed. The exit code is the command's.

Nothing needs tidying up by hand. Each place in the queue is a file held open by a small keeper process, and the
system lets go of it however that process ends. If the caller goes away (closed session, stopped task), the keeper
stops the command. If the keeper itself is killed, the next in line stops whatever it left running. The time limit
counts only time the computer was awake.

Everyone has to follow the same order, or two runs can each wait for the other. So the copy on the main branch is the one
every checkout uses, through the shared state folder. After a change here raise RULES: runs already waiting then pick up the
new copy and keep their place. As a last resort, a lane left idle for a minute goes to whoever has waited longest.
"""
import argparse
import fcntl
import functools
import json
import os
import re
import select
import signal
import subprocess
import sys
import time
from pathlib import Path

RULES = 8
LANES = ('mac', 'phone')
FIRST, SHORT, ORDINARY, BACKGROUND = 0, 0.5, 1, 2
SHORT_LIMIT = 3
# An ordinary run that has waited this long no longer lets newer short runs past.
PATIENT_FOR = float(os.environ.get('CS_TURNS_PATIENT', 15 * 60))
HELD_UP, GUARANTEED = [float(n) for n in os.environ.get('CS_TURNS_PATIENCE', '10800,600').split(',')]
STATE = Path(os.environ.get('CS_TURNS_DIR') or Path.home() / 'Library/Caches/character-sheet-turns')
MARK = 'CS_TURN_ID'
IDLE = float(os.environ.get('CS_TURNS_IDLE', 60))
STALLED = float(os.environ.get('CS_TURNS_STALLED', 10 * 60))
SHARED = STATE / 'turn.py'
NEEDED = {'id', 'lanes', 'checkout', 'command', 'since', 'running', 'rank'}
KEEP_LOGS = int(os.environ.get('CS_TURNS_LOGS', 200))
TIME_LIMIT = 124
# Shared services that a run may start and that others then use.
SERVICES = re.compile(r'\badb\b.*fork-server|qemu-system|/emulator/|netsimd|crashpad_handler|GradleDaemon')


def lock(path, wait):
    """An open file holding the lock, or None when someone else has it."""
    f = open(path, 'a+')
    try:
        fcntl.flock(f, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        return f
    except BlockingIOError:
        f.close()
        return None


def write(f, ticket):
    f.seek(0)
    f.truncate()
    json.dump(ticket, f)
    f.flush()


def rules_in(path):
    """The number of a copy of this script, or 0 when there is none that works."""
    try:
        text = path.read_text()
        compile(text, str(path), 'exec')
        return int(re.search(r'^RULES = (\d+)$', text, re.M)[1])
    except (OSError, SyntaxError, ValueError, TypeError):
        return 0


def share():
    """Makes this copy the one everybody uses, if it is newer and on the main branch."""
    here = Path(__file__).resolve()
    if here == SHARED.resolve() or rules_in(SHARED) >= RULES:
        return
    branch = subprocess.run(['git', '-C', str(here.parent), 'branch', '--show-current'], capture_output=True, text=True).stdout.strip()
    if branch == 'main':
        new = SHARED.with_suffix(f'.{os.getpid()}')
        new.write_text(here.read_text())
        new.replace(SHARED)


def is_running(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def began(pid):
    return subprocess.run(['ps', '-o', 'lstart=', '-p', str(pid)], capture_output=True, text=True).stdout.strip()


def left_running(ticket):
    """Every process a turn started: its first one, all with its mark in their environment, and their children."""
    marked, parent = set(), {}
    # macOS hides the environment of its own programs, such as /bin/sh, so the first process is known by number and
    # start time as well.
    if ticket.get('root') and began(ticket['root'][0]) == ticket['root'][1]:
        marked.add(ticket['root'][0])
    names = {}
    for line in subprocess.run(['ps', 'axww', '-o', 'pid=,ppid=,stat=,command='], capture_output=True, text=True).stdout.splitlines():
        pid, ppid, state, command = (line.split(None, 3) + [''])[:4]
        if state.startswith('Z'):  # Already dead, only not yet collected.
            continue
        parent[int(pid)] = int(ppid)
        names[int(pid)] = command
    for line in subprocess.run(['ps', 'axeww', '-o', 'pid=,command='], capture_output=True, text=True).stdout.splitlines():
        if f"{MARK}={ticket['id']}" in line:
            marked.add(int(line.split(None, 1)[0]))
    while more := {p for p, up in parent.items() if up in marked} - marked:
        marked |= more
    return {p for p in marked & parent.keys() if p != os.getpid() and not SERVICES.search(names.get(p, ''))}


def send(ticket, sig):
    for pid in left_running(ticket):
        try:
            os.kill(pid, sig)
        except ProcessLookupError:
            pass


def stop(ticket):
    for sig, patience in ((signal.SIGTERM, 8), (signal.SIGKILL, 2)):
        end = time.monotonic() + patience
        send(ticket, sig)
        send(ticket, signal.SIGCONT)  # A paused process only acts on the signal once it carries on.
        while left_running(ticket):
            if time.monotonic() > end:
                break
            time.sleep(0.3)
        else:
            return


def tickets():
    """Live places in the queue, oldest first. Call it while holding the door. Clears up after dead keepers."""
    live = []
    for path in sorted((STATE / 'queue').glob('*.json')):
        held = lock(path, wait=False)
        if held:
            try:
                ticket = json.loads(path.read_text())
                if isinstance(ticket, dict) and 'id' in ticket:
                    stop(ticket)
            except ValueError:
                pass  # Its keeper died before writing it, so nothing had started.
            path.unlink(missing_ok=True)
            held.close()
            continue
        try:
            ticket = json.loads(path.read_text())
            if isinstance(ticket, dict) and NEEDED <= ticket.keys():
                live.append(ticket)
        except (OSError, ValueError):
            pass  # The keeper is between creating its file and filling it in, which it does behind the door.
    return live


@functools.lru_cache(maxsize=1)
def pressure(_moment):
    return subprocess.run(['sysctl', '-n', 'kern.memorystatus_vm_pressure_level'], capture_output=True, text=True).stdout.strip()


def memory_is_short():
    """macOS's own reading: 1 is normal, 2 a warning, 4 critical."""
    level = os.environ.get('CS_TURNS_MEMORY')
    if level is None and sys.platform == 'darwin':
        level = pressure(int(time.monotonic() / 2))  # Asked many times over for a long queue, so once every two seconds.
    return level not in (None, '', '1')


def has_the_computer(t):
    """A release check on this computer. Load makes its pages slow and fails it, so nothing new starts beside it, on the
    test phone either. A phone run already going is left to finish: a release check waits only for its own lane."""
    return t['running'] and t.get('rank') == FIRST and 'mac' in t['lanes']


def room_for_two(running):
    """A browser run spends most of its time waiting for pages, so a second one fits when the computer is really idle."""
    told = os.environ.get('CS_TURNS_ROOM')
    if told is not None:
        return told == '1'
    settled = all(time.time() - t['since'] > 30 for t in running)  # Long enough for the load to show it.
    return settled and os.getloadavg()[0] < (os.cpu_count() or 1) and not memory_is_short()


def asked_at(t):
    place = t['id'].split('-')[0]
    # An older copy let any text through as a place. Such a run may be going, so it still counts.
    return int(place) / 1e9 if place.isdecimal() else t['since']


def held_by_memory(me):
    """Memory never holds up a release check. It waits only for its own lane."""
    return me['rank'] != FIRST and memory_is_short()


def in_the_way(t, me):
    return bool(set(t['lanes']) & set(me['lanes'])) or t['checkout'] == me['checkout'] or has_the_computer(t) or held_by_memory(me)


def longest_waiting(me, live):
    """Whether nothing running holds this place up, and nobody else in that position has waited longer."""
    running = [t for t in live if t['running'] and t['id'] != me['id']]
    free = [t for t in live if t.get('rules') and not t['running'] and not any(in_the_way(r, t) for r in running)]
    return min(free, key=lambda t: (t['rank'] == BACKGROUND, asked_at(t), t['id']), default=me)['id'] == me['id'] and not any(in_the_way(r, me) for r in running)


def stalled(live):
    """Says so when only release checks have been getting through."""
    now = time.time()
    said = []
    for lane in LANES:
        mine = [t for t in live if lane in t['lanes'] and t.get('rank') not in (FIRST, BACKGROUND)]
        waiting = [t for t in mine if not t['running'] and now - asked_at(t) > STALLED]
        if not waiting or any(t['running'] for t in mine):
            continue
        try:
            past = [json.loads(line) for line in (STATE / 'history.jsonl').read_text().splitlines()[-500:]]
        except (OSError, ValueError):
            past = []
        last = max([h['at'] + h['ran'] for h in past if lane in h['lanes'] and h.get('rank') != FIRST], default=0)
        quiet = now - max(last, min(map(asked_at, waiting)))
        if quiet > STALLED:
            said.append(f'STALLED: nothing ordinary has run on {lane} for {round(quiet / 60)} minutes, and {len(waiting)} have waited that long or more')
    return said


def order(t):
    rank = t.get('rank', ORDINARY)
    # A run from before rules had numbers may not know about this, and would wait for the very run that waits for it.
    if rank == ORDINARY and t.get('rules') and time.time() - asked_at(t) > PATIENT_FOR:
        rank = SHORT
    return rank, t['id']


def blockers(me, live):
    """Who this place waits for. Empty means go. For a running background job, whom it should make way for."""
    ahead = [t for t in live if t['id'] != me['id'] and (t['running'] or order(t) < order(me))]
    busy = {t['checkout'] for t in ahead if t['running']}
    # Someone waiting for their own checkout to finish holds up nobody else.
    ahead = [t for t in ahead if t['running'] or t['checkout'] not in busy or t['checkout'] == me['checkout']]
    clash = [t for t in ahead if set(t['lanes']) & set(me['lanes']) or t['checkout'] == me['checkout'] or has_the_computer(t)]
    if len(clash) == 1 and clash[0]['running'] and clash[0]['checkout'] != me['checkout'] and me['lanes'] == clash[0]['lanes'] == ['mac'] and FIRST not in (me['rank'], clash[0].get('rank')) and room_for_two(clash):
        return []
    # Short of memory: one thing at a time, strictly in order, so neither lane can starve the other.
    return clash or (ahead if ahead and held_by_memory(me) else [])


def about(t):
    minutes = round((time.time() - t['since']) / 60)
    state = 'running' if t['running'] else 'paused' if t.get('paused') else 'waiting'
    rank = {FIRST: ', first', SHORT: ', short', BACKGROUND: ', background'}.get(t.get('rank'), '')
    return f"{Path(t['checkout']).name}: {t['command'][:70]} ({state} {minutes} min, {'+'.join(t['lanes'])}{rank})"


def say(text):
    try:
        print(text, flush=True)
    except (BrokenPipeError, ValueError):
        pass


def keeper(lanes, limit, rank, command):
    """Holds the place, runs the command, and lets go. Its stdin closes when the caller goes away."""
    signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    caller_left = lambda wait: bool(select.select([sys.stdin], [], [], wait)[0])
    top = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True).stdout.strip() or os.getcwd()
    asked = float(os.environ.pop('CS_TURN_ASKED', 0)) or time.time()
    with lock(STATE / 'door', wait=True):
        me = dict(id=f"{os.environ.get('CS_TURN_PLACE') or time.time_ns()}-{os.getpid()}", lanes=lanes, checkout=top, command=' '.join(' '.join(command).split()), since=asked, running=False, rank=rank, rules=RULES)
        path = STATE / 'queue' / f"{me['id']}.json"
        place = lock(path, wait=True)
        write(place, me)
    log = STATE / 'logs' / f"{me['id']}.log"
    own_text = Path(__file__).read_bytes()
    code = 1
    held_from = time.monotonic() - (time.time() - asked)
    quiet_since = None

    def may_go():
        """Takes the turn if nobody is in the way. Returns who is."""
        nonlocal quiet_since
        if rank == BACKGROUND and time.monotonic() - held_from > HELD_UP:
            me['rank'] = ORDINARY  # Its place is older than any ordinary run still waiting, so it goes next.
        with lock(STATE / 'door', wait=True):
            live = tickets()
            waiting_for = blockers(me, live)
            if waiting_for and not me.get('paused'):
                quiet_since = (quiet_since or time.monotonic()) if longest_waiting(me, live) else None
                if quiet_since and time.monotonic() - quiet_since > IDLE:
                    waiting_for = []
            me.update(running=not waiting_for)
            if me['running']:
                me.update(since=time.time(), paused=False)
            write(place, me)
        return waiting_for

    try:
        told = warned = False
        while waiting_for := may_go():
            if not told:
                told = True
                more = f' and {len(waiting_for) - 1} more' if len(waiting_for) > 1 else ''
                say(f'Waiting for {about(waiting_for[0])}{more}')
            if not warned and time.time() - asked > STALLED:
                with lock(STATE / 'door', wait=True):
                    warned = stalled(tickets())
                if warned:
                    say('\n'.join(warned))
            if SHARED.exists() and SHARED.read_bytes() != own_text and rules_in(SHARED) > RULES:
                # The same process carries on with the new rules, so its caller notices nothing.
                os.environ.update(CS_TURN_PLACE=me['id'].split('-')[0], CS_TURN_ASKED=str(asked))
                os.execv(sys.executable, [sys.executable, str(SHARED), *sys.argv[1:]])
            if caller_left(1):
                return 1
        started, clock = time.time(), time.monotonic()
        say(f"Started after {round(started - asked)}s. Log: {log}")
        with open(log, 'wb') as out:
            try:
                run = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                       start_new_session=True, env={**os.environ, MARK: me['id'], 'CS_TURN_LANES': ','.join(lanes)})
            except OSError as e:
                say(f'Could not start: {e}')
                return 127
        me['root'] = [run.pid, began(run.pid)]
        with lock(STATE / 'door', wait=True):
            write(place, me)
        why, resumed, shown = '', clock, 0
        while run.poll() is None and not why:
            if caller_left(0.3 if rank != BACKGROUND else 1):
                why = 'the caller went away'
            elif not me.get('paused') and time.monotonic() - clock > limit * 60:
                why = f'it passed {limit:g} minutes'
            elif me.get('paused'):
                if not may_go():
                    clock += time.monotonic() - held_from  # Paused time does not count towards the limit.
                    resumed = time.monotonic()
                    send(me, signal.SIGCONT)
            elif rank == BACKGROUND:
                if me['rank'] == ORDINARY and time.monotonic() - resumed > GUARANTEED:
                    me['rank'] = BACKGROUND
                    with lock(STATE / 'door', wait=True):
                        write(place, me)
                with lock(STATE / 'door', wait=True):
                    live = [t for t in tickets() if not t['running']]
                if me['rank'] == BACKGROUND and blockers(me, live):
                    for _ in range(2):  # Again, for anything started during the first pass.
                        send(me, signal.SIGSTOP)
                    held_from = time.monotonic()
                    me.update(running=False, paused=True, since=time.time())
                    with lock(STATE / 'door', wait=True):
                        write(place, me)
            if sys.stdout.isatty():  # A person is watching.
                with open(log, 'rb') as f:
                    f.seek(shown)
                    new = f.read()
                shown += len(new)
                sys.stdout.buffer.write(new)
                sys.stdout.flush()
        if why:
            stop(me)
            run.wait()
        code = TIME_LIMIT if why else run.returncode if run.returncode >= 0 else 128 - run.returncode
        stop(me)
        tail = log.read_bytes()[shown:][-6000:].decode(errors='replace').splitlines()[-40:]
        say('\n'.join(tail))
        say(f"{f'Stopped because {why}' if why else 'Finished'}: exit {code}, {round(time.time() - started)}s. Full log: {log}")
        with open(STATE / 'history.jsonl', 'a') as f:
            f.write(json.dumps(dict(at=round(started), lanes=lanes, rank=rank, checkout=Path(top).name, command=me['command'][:200],
                                    waited=round(started - asked), ran=round(time.time() - started), exit=code)) + '\n')
        return code
    finally:
        path.unlink(missing_ok=True)
        place.close()
        clear_logs()


def clear_logs():
    """Keeps the newest logs by when they were written, since a place in the queue can be given an early number, and
    never touches the log of a run still in the queue."""
    live = {p.stem for p in (STATE / 'queue').glob('*.json')}
    logs = []
    for p in (STATE / 'logs').glob('*.log'):
        try:
            logs.append((p.stat().st_mtime, p))
        except FileNotFoundError:
            pass  # Another run is clearing up too.
    for _, p in sorted(logs)[:-KEEP_LOGS]:
        if p.stem not in live:
            p.unlink(missing_ok=True)


def main():
    for folder in ('queue', 'logs'):
        (STATE / folder).mkdir(parents=True, exist_ok=True)
    share()
    if SHARED.exists() and Path(__file__).resolve() != SHARED.resolve() and rules_in(SHARED):
        os.execv(sys.executable, [sys.executable, str(SHARED), *sys.argv[1:]])
    if sys.argv[1:] == ['memory']:
        # What a test started outside the queue asks before it begins. A release check needs the computer to itself.
        with lock(STATE / 'door', wait=True):
            release = any(map(has_the_computer, tickets()))
        busy = 'Memory is nearly full' if memory_is_short() else 'A release check is running' if release else ''
        print(busy or 'Fine')
        return int(bool(busy))
    if sys.argv[1:] == ['status']:
        with lock(STATE / 'door', wait=True):
            live = tickets()
        full = ['MEMORY NEARLY FULL: one run at a time, apart from release checks'] if memory_is_short() else []
        print('\n'.join([*full, *stalled(live), *map(about, live)]) or 'Free')
        return 0
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('lanes', help='mac, phone, mac,phone or status')
    parser.add_argument('--limit', type=float, default=45, help='stop the command after this many minutes awake (45)')
    parser.add_argument('--first', action='store_const', dest='rank', const=FIRST, default=ORDINARY, help='a release check')
    parser.add_argument('--short', action='store_const', dest='rank', const=SHORT, help='done within three minutes, or stopped')
    parser.add_argument('--background', action='store_const', dest='rank', const=BACKGROUND, help='long work nobody is waiting for')
    parser.add_argument('--keeper', action='store_true', help=argparse.SUPPRESS)
    given = sys.argv[1:]
    split = given.index('--') if '--' in given else len(given)
    args, command = parser.parse_args(given[:split]), given[split + 1:]
    lanes = sorted(set(args.lanes.split(',')))
    if set(lanes) - set(LANES) or not command:
        parser.error('say which lane, then the command: turn.py mac -- npm run verify')
    place = os.environ.get('CS_TURN_PLACE')
    if place and not (re.fullmatch('[0-9]{19}', place) and int(place) < time.time_ns() + 60e9):
        parser.error(f'CS_TURN_PLACE is "{place}", but it has to be the time the job first asked, in nanoseconds: 19 digits, as '
                     "`python3 -c 'import time; print(time.time_ns())'` prints. Leave it unset to join at the end")
    if args.keeper:
        return keeper(lanes, min(args.limit, SHORT_LIMIT) if args.rank == SHORT else args.limit, args.rank, command)
    if os.environ.get(MARK):  # Already inside a turn.
        missing = set(lanes) - set(os.environ.get('CS_TURN_LANES', '').split(','))
        if missing:
            print(f"This turn does not hold {', '.join(missing)}. Ask for both at the start: turn.py mac,phone -- <command>")
            return 2
        return subprocess.run(command).returncode
    held = subprocess.Popen([sys.executable, __file__, *given[:split], '--keeper', '--', *command],
                            stdin=subprocess.PIPE, start_new_session=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    # A wrapper such as in-turn.ts names itself and its parent here: killed on its own, it would leave this waiting for nobody.
    callers = [int(pid) for pid in os.environ.get('CS_TURN_CALLERS', '').split()]
    parent = os.getppid()
    try:
        while True:
            try:
                return held.wait(1 if callers else None)
            except subprocess.TimeoutExpired:
                if os.getppid() != parent or not all(map(is_running, callers)):
                    return 143
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    sys.exit(main())

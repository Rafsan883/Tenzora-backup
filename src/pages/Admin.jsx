import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { Users, Crown, Check, Trash2, ExternalLink } from 'lucide-react';
import AccountShell from '../components/account/AccountShell';
import OnlineUsers from '../components/common/OnlineUsers';
import { io } from 'socket.io-client';
import { createOnlineSocket } from '../services/onlineSocket';
import { backendApi } from '../services/api';
import './AccountC.css';

export default function Admin() {
  const { user } = useAuth();
  const navigate = useNavigate();
  
  const [onlineStats, setOnlineStats] = useState({ total: 0, registered: 0, guests: 0, users: [] });
  const [tickets, setTickets] = useState([]);
  const [ticketError, setTicketError] = useState('');
  useEffect(() => {
    if (user?.role !== 'admin') return;
    const controller = new AbortController();
    backendApi.get('/support/tickets', { signal: controller.signal }).then(response => setTickets(response.data.tickets)).catch(error => { if (!controller.signal.aborted) setTicketError(error.response?.data?.message || 'Could not load support requests.'); });
    return () => controller.abort();
  }, [user]);



  const setTicketStatus = async (id, status) => {
    try {
      await backendApi.patch(`/support/tickets/${id}`, { status });
      setTickets(prev => prev.map(t => t._id === id ? { ...t, status } : t));
    } catch { setTicketError('Could not update this request.'); }
  };
  const deleteTicket = async (id) => {
    if (!window.confirm('Delete this request permanently?')) return;
    try {
      await backendApi.delete(`/support/tickets/${id}`);
      setTickets(prev => prev.filter(t => t._id !== id));
    } catch { setTicketError('Could not delete this request.'); }
  };

  // Connect to online server to get detailed user list
  useEffect(() => {
    if (!user || user.role !== 'admin') {
      navigate('/');
      return;
    }

    const socket = import.meta.env.VITE_ONLINE_WS_URL
      ? createOnlineSocket(import.meta.env.VITE_ONLINE_WS_URL)
      : io(import.meta.env.VITE_ONLINE_SERVER_URL || 'http://localhost:7861');
    
    socket.on('connect', () => {
      socket.emit('identify-user', {
        token: localStorage.getItem('token'),
        isRegistered: true,
        isAdmin: true,
        username: user.username || '',
        displayName: user.displayName || user.username || '',
        avatar: user.avatar || '',
        profileId: user.profileId || ''
      });
    });

    socket.on('disconnect', () => {
    });

    socket.on('online-count', (stats) => {
      setOnlineStats(stats);
    });

    socket.on('user-updated', (updatedUser) => {
      setOnlineStats(prevStats => {
        const updatedUsers = prevStats.users.map(user => {
          if (user.username === updatedUser.username) {
            return {
              ...user,
              displayName: updatedUser.displayName || user.displayName,
              avatar: updatedUser.avatar || user.avatar,
              profileId: updatedUser.profileId || user.profileId
            };
          }
          return user;
        });
        return {
          ...prevStats,
          users: updatedUsers
        };
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [user, navigate]);

  if (!user || user.role !== 'admin') {
    return null;
  }

  return (
    <AccountShell footer contentClassName="tz-admin">
        {/* Admin Panel */}
        <div className="rounded-2xl border border-white/10 bg-[#0a0a0a]/90 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.2)] backdrop-blur-md md:p-8">
          <h1 className="mb-6 flex items-center gap-2 text-xl font-medium md:text-2xl">
            <Users size={22} className="text-discord-500" />
            Admin Panel
          </h1>

          {/* Online Users Section */}
          <div className="space-y-4 md:space-y-6">
            <h2 className="text-base md:text-lg font-medium text-white flex items-center gap-2">
              <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
              Online Users ({onlineStats.total})
            </h2>

            <div className="flex flex-wrap gap-3 md:gap-4 text-sm">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-discord-500" />
                <span className="text-white/60">Registered: {onlineStats.registered}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-gray-500" />
                <span className="text-white/60">Guests: {onlineStats.guests}</span>
              </div>
            </div>

            {onlineStats.users && onlineStats.users.length > 0 ? (
              <div className="space-y-4 md:grid md:grid-cols-2 md:gap-4 md:space-y-0">
                {onlineStats.users.map((user, index) => (
                  <Link
                        key={index}
                        to={`/user/${user.profileId || user.username}`}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border border-white/10 bg-[#0a0a0a]/90 p-3 backdrop-blur-md transition-all hover:border-white/20 hover:bg-white/[0.04] md:gap-4 md:p-4`}
                    >
                    <div className="w-10 h-10 md:w-12 md:h-12 rounded-full overflow-hidden bg-[#2a2a2a] flex-shrink-0">
                      {user.avatar ? (
                        <img
                          src={user.avatar}
                          alt={user.displayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-base font-medium text-white/60 md:text-lg">
                          {(user.displayName || user.username)[0].toUpperCase()}
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm md:text-base font-medium text-white truncate">
                          {user.displayName || user.username}
                        </h3>
                        {user.isAdmin && (
                          <div className="flex items-center gap-1 text-purple-500">
                            <Crown size={10} className="md:w-3 md:h-3" />
                            <span className="text-[9px] font-medium uppercase md:text-[10px]">Admin</span>
                          </div>
                        )}
                      </div>
                      <p className="text-xs text-white/40 truncate">
                        @{user.username}
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                      <span className="text-[10px] md:text-xs text-white/40 hidden sm:inline">Online</span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="text-center py-12">
                <p className="text-white/40 text-sm">No registered users online right now</p>
              </div>
            )}
          </div>
        </div>
      <section className="mx-auto mt-6 w-full rounded-2xl border border-white/10 bg-[#0a0a0a]/90 px-4 py-6 shadow-[0_20px_60px_rgba(0,0,0,0.2)] backdrop-blur-md">
        <h2 className="mb-4 text-xl font-medium">Contact messages and episode reports</h2>
        {ticketError && <p role="alert" className="text-red-400">{ticketError}</p>}
        {!tickets.length && !ticketError && <p className="text-white/50">No support requests yet.</p>}
        {tickets.map(ticket => <article key={ticket._id} className="mb-3 rounded-lg border border-white/10 bg-white/[0.02] p-4 backdrop-blur-md">
          <h3 className="font-medium">{ticket.subject || `Episode report — anime #${ticket.animeId}, episode ${ticket.episode}`}</h3>
          <p className="text-sm text-white/50">{ticket.name} {ticket.email} · {new Date(ticket.createdAt).toLocaleString()}</p>
          <p className="text-sm">{ticket.issues?.join(', ')}</p>
          <p className="whitespace-pre-wrap">{ticket.message}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${ticket.status === 'resolved' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/40 bg-amber-500/10 text-amber-300'}`}>{ticket.status === 'resolved' ? 'Resolved' : 'Open'}</span>
            {ticket.animeId && <Link to={`/watch/${ticket.animeId}${ticket.episode ? `?ep=${ticket.episode}` : ''}`} className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold text-white/75 hover:bg-white hover:text-black">Open anime <ExternalLink size={12} /></Link>}
            {ticket.status !== 'resolved'
              ? <button type="button" onClick={() => setTicketStatus(ticket._id, 'resolved')} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-black hover:bg-emerald-300"><Check size={12} /> Mark resolved</button>
              : <button type="button" onClick={() => setTicketStatus(ticket._id, 'open')} className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold text-white/75 hover:bg-white hover:text-black">Reopen</button>}
            <button type="button" onClick={() => deleteTicket(ticket._id)} className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] font-semibold text-red-300 hover:bg-red-500 hover:text-white"><Trash2 size={12} /> Delete</button>
          </div>
        </article>)}
      </section>
    </AccountShell>
  );
}

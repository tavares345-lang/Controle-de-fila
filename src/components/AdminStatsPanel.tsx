import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { formatDateBr, formatDurationMinutes, formatWeekdayShortBr } from '../lib/format.ts';
import type { AdminStatsSummary, DailyTripStat } from '../types.ts';

interface AdminStatsPanelProps {
  stats: AdminStatsSummary | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

type PeriodFilter = '7d' | '14d' | '30d' | 'all';

function subtractDaysFromDateStr(dateStr: string, days: number): string {
  const base = new Date(`${dateStr}T12:00:00-03:00`);
  if (Number.isNaN(base.getTime())) return dateStr;
  base.setDate(base.getDate() - days);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AdminStatsPanel({ stats, loading, error, onRefresh }: AdminStatsPanelProps) {
  const [period, setPeriod] = useState<PeriodFilter>('7d');

  const computed = useMemo(() => {
    if (!stats) return null;

    const cutoffDateStr =
      period === '7d'
        ? subtractDaysFromDateStr(stats.todayDateStr, 6)
        : period === '14d'
          ? subtractDaysFromDateStr(stats.todayDateStr, 13)
          : period === '30d'
            ? subtractDaysFromDateStr(stats.todayDateStr, 29)
            : '';

    const filteredTrips = cutoffDateStr
      ? stats.trips.filter((t) => t.dateStr >= cutoffDateStr)
      : stats.trips;

    const byDateMap = new Map<
      string,
      {
        totalTrips: number;
        normalTrips: number;
        adiantouTrips: number;
        abertura4hTrips: number;
        sumWaitEncaixe: number;
        sumWaitTotal: number;
        maxWaitTotal: number;
      }
    >();

    let sumWaitEncaixeAll = 0;
    let sumWaitTotalAll = 0;
    let todayTrips = 0;

    for (const trip of filteredTrips) {
      if (trip.dateStr === stats.todayDateStr) {
        todayTrips += 1;
      }
      sumWaitEncaixeAll += trip.waitToEncaixeMinutes;
      sumWaitTotalAll += trip.waitTotalMinutes;

      const cur = byDateMap.get(trip.dateStr) ?? {
        totalTrips: 0,
        normalTrips: 0,
        adiantouTrips: 0,
        abertura4hTrips: 0,
        sumWaitEncaixe: 0,
        sumWaitTotal: 0,
        maxWaitTotal: 0,
      };

      cur.totalTrips += 1;
      if (trip.platformReason === 'adiantou') {
        cur.adiantouTrips += 1;
      } else if (trip.platformReason === 'abertura_4h') {
        cur.abertura4hTrips += 1;
      } else {
        cur.normalTrips += 1;
      }
      cur.sumWaitEncaixe += trip.waitToEncaixeMinutes;
      cur.sumWaitTotal += trip.waitTotalMinutes;
      if (trip.waitTotalMinutes > cur.maxWaitTotal) {
        cur.maxWaitTotal = trip.waitTotalMinutes;
      }

      byDateMap.set(trip.dateStr, cur);
    }

    const dailyStatsDesc: DailyTripStat[] = Array.from(byDateMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([dateStr, agg]) => ({
        dateStr,
        weekdayLabel: formatWeekdayShortBr(dateStr),
        totalTrips: agg.totalTrips,
        normalTrips: agg.normalTrips,
        adiantouTrips: agg.adiantouTrips,
        abertura4hTrips: agg.abertura4hTrips,
        avgWaitToEncaixeMinutes: Math.round(agg.sumWaitEncaixe / agg.totalTrips),
        avgWaitTotalMinutes: Math.round(agg.sumWaitTotal / agg.totalTrips),
        maxWaitTotalMinutes: agg.maxWaitTotal,
      }));

    // Build chronological chart series (oldest -> newest)
    const chartSeries = [...dailyStatsDesc].reverse().slice(-14);
    const maxTripsInChart = chartSeries.reduce(
      (max, item) => (item.totalTrips > max ? item.totalTrips : max),
      1
    );

    const totalTrips = filteredTrips.length;
    const activeDays = dailyStatsDesc.length;
    const avgTripsPerDay = activeDays > 0 ? totalTrips / activeDays : 0;
    const avgWaitEncaixeMinutes =
      totalTrips > 0 ? Math.round(sumWaitEncaixeAll / totalTrips) : 0;
    const avgWaitTotalMinutes =
      totalTrips > 0 ? Math.round(sumWaitTotalAll / totalTrips) : 0;

    return {
      totalTrips,
      todayTrips,
      activeDays,
      avgTripsPerDay,
      avgWaitEncaixeMinutes,
      avgWaitTotalMinutes,
      dailyStatsDesc,
      chartSeries,
      maxTripsInChart,
    };
  }, [stats, period]);

  if (loading && !stats) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-24 rounded-2xl border border-slate-200 bg-white animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-2xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (error && !stats) {
    return (
      <div className="rounded-2xl border border-red-200 bg-white p-5 space-y-3">
        <p className="text-sm font-semibold text-red-800">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold rounded-xl bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>Tentar novamente</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Toolbar: Period selector + Refresh */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 self-start"
          role="group"
          aria-label="Período das estatísticas"
        >
          {(
            [
              { id: '7d', label: '7 dias' },
              { id: '14d', label: '14 dias' },
              { id: '30d', label: '30 dias' },
              { id: 'all', label: 'Tudo' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPeriod(opt.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                period === opt.id
                  ? 'bg-white text-blue-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600">
          {stats && stats.activeWaitingCount > 0 ? (
            <span className="font-mono-tabular">
              Na espera agora: <strong className="text-slate-900">{stats.activeWaitingCount}</strong> · média atual{' '}
              <strong className="text-slate-900">
                {formatDurationMinutes(stats.activeWaitingAvgMinutes)}
              </strong>
            </span>
          ) : (
            <span>Nenhuma unidade aguardando na espera agora</span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Viagens hoje</p>
          <p className="mt-1 text-2xl sm:text-3xl font-bold text-slate-900 font-mono-tabular">
            {computed?.todayTrips ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-tabular">
            {computed?.totalTrips ?? 0} no período selecionado
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Média de viagens por dia</p>
          <p className="mt-1 text-2xl sm:text-3xl font-bold text-slate-900 font-mono-tabular">
            {(computed?.avgTripsPerDay ?? 0).toFixed(1).replace('.', ',')}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-tabular">
            {computed?.activeDays ?? 0} dia(s) com viagens
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Espera média até encaixe</p>
          <p className="mt-1 text-2xl sm:text-3xl font-bold text-blue-800 font-mono-tabular">
            {computed && computed.totalTrips > 0
              ? formatDurationMinutes(computed.avgWaitEncaixeMinutes)
              : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Disponível até entrar na vaga</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Tempo médio até plataforma</p>
          <p className="mt-1 text-2xl sm:text-3xl font-bold text-slate-900 font-mono-tabular">
            {computed && computed.totalTrips > 0
              ? formatDurationMinutes(computed.avgWaitTotalMinutes)
              : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Disponível até entrada na plataforma</p>
        </div>
      </div>

      {!computed || computed.dailyStatsDesc.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-800">
            Nenhuma viagem registrada neste período
          </p>
          <p className="text-xs sm:text-sm text-slate-500">
            Assim que as unidades entrarem na plataforma, o total diário de viagens e o tempo médio de espera aparecerão aqui automaticamente.
          </p>
        </div>
      ) : (
        <>
          {/* Daily Bar Chart */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Viagens realizadas por dia
              </h2>
              <span className="text-xs text-slate-500 font-mono-tabular">
                Últimos {computed.chartSeries.length} dia(s) com movimento
              </span>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="flex items-end gap-2 sm:gap-3 min-w-[340px] h-44 pt-6 border-b border-slate-200">
                {computed.chartSeries.map((day) => {
                  const pct = Math.max(8, Math.round((day.totalTrips / computed.maxTripsInChart) * 100));
                  const shortDate = formatDateBr(day.dateStr).slice(0, 5);
                  return (
                    <div
                      key={day.dateStr}
                      className="flex-1 min-w-[40px] h-full flex flex-col items-center justify-end gap-1.5"
                    >
                      <span className="text-xs font-bold text-slate-800 font-mono-tabular">
                        {day.totalTrips}
                      </span>
                      <div
                        className="w-full max-w-[44px] rounded-t-md bg-blue-700 transition-all duration-200"
                        style={{ height: `${pct}%` }}
                        title={`${formatDateBr(day.dateStr)}: ${day.totalTrips} viagem(ns) · Espera média até plataforma: ${formatDurationMinutes(day.avgWaitTotalMinutes)}`}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex items-start gap-2 sm:gap-3 min-w-[340px] pt-2">
                {computed.chartSeries.map((day) => {
                  const shortDate = formatDateBr(day.dateStr).slice(0, 5);
                  return (
                    <div key={`lbl-${day.dateStr}`} className="flex-1 min-w-[40px] text-center">
                      <span className="block text-[11px] font-semibold text-slate-700 font-mono-tabular">
                        {shortDate}
                      </span>
                      <span className="block text-[10px] text-slate-400 capitalize">
                        {day.weekdayLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Daily Breakdown Table */}
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200 flex items-baseline justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">Detalhamento diário</h2>
              <span className="text-xs text-slate-500">Tempos calculados em Brasília</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4 whitespace-nowrap">Data</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Viagens</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Espera p/ encaixe</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Tempo até plataforma</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Maior tempo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {computed.dailyStatsDesc.map((day) => {
                    const details: string[] = [];
                    if (day.normalTrips > 0) details.push(`${day.normalTrips} normal`);
                    if (day.adiantouTrips > 0) details.push(`${day.adiantouTrips} adiantou`);
                    if (day.abertura4hTrips > 0) details.push(`${day.abertura4hTrips} 04h`);

                    return (
                      <tr key={day.dateStr} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className="font-semibold text-slate-900 font-mono-tabular">
                            {formatDateBr(day.dateStr)}
                          </span>
                          <span className="ml-2 text-xs text-slate-500 capitalize">
                            · {day.weekdayLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <span className="font-bold text-slate-900 font-mono-tabular">
                            {day.totalTrips}
                          </span>
                          {details.length > 0 && (
                            <span className="hidden md:inline ml-1.5 text-xs text-slate-500">
                              ({details.join(' · ')})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold text-blue-800 font-mono-tabular whitespace-nowrap">
                          {formatDurationMinutes(day.avgWaitToEncaixeMinutes)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold text-slate-800 font-mono-tabular whitespace-nowrap">
                          {formatDurationMinutes(day.avgWaitTotalMinutes)}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-600 font-mono-tabular whitespace-nowrap">
                          {formatDurationMinutes(day.maxWaitTotalMinutes)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

import React, { memo, useMemo } from 'react';
import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
  type ChartData,
  type ChartOptions,
} from 'chart.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend
);

type MonthlyLateEntry = {
  month: string;
  late_count: number;
};

type ChartMonthlyProps = {
  data: MonthlyLateEntry[];
};

export function monthLabel(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, monthNumber! - 1, 1));
  const monthName = date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return `${monthName} ${String(year! % 100).padStart(2, "0")}`;
}

function ChartMonthly({ data }: ChartMonthlyProps) {
  const options = useMemo<ChartOptions<'bar'>>(() => ({
    responsive: true,
    plugins: {
      legend: {
        display: false,
      },
      title: {
        display: false,
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        grid: {
          display: true,
          drawBorder: false,
          color: "rgba(0, 0, 0, 0.05)",
        },
      },
      x: {
        grid: {
          display: false,
        },
      },
    },
  }), []);

  const chartData = useMemo<ChartData<'bar', number[], string>>(() => ({
    labels: data.map((d) => monthLabel(d.month)),
    datasets: [
      {
        label: "Late Entries",
        data: data.map((d) => d.late_count),
        backgroundColor: "#6366f1",
        borderRadius: 8,
        hoverBackgroundColor: "#4f46e5",
      },
    ],
  }), [data]);

  return (
    <figure className="h-64">
      <figcaption className="sr-only">
        Monthly late entries bar chart showing late count per month.
      </figcaption>
      <div role="img" aria-label={`Monthly late entries chart: ${data.map(d => {
        return `${monthLabel(d.month)}: ${d.late_count} late`;
      }).join(", ")}`}>
        <Bar options={options} data={chartData} />
      </div>
    </figure>
  );
}

export default memo(ChartMonthly);

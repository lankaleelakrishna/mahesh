import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { PayrollCalculator } from './payroll.calculator';

interface SavePayrollPayload {
  emp: any;
  salary: any;
  calc: any;
  month: number;
  year: number;
  workingDays: number;
  presentDays: number;
  lopDays: number;
}

@Injectable()
export class PayrollScheduler {
  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 0 1 * *')
  async autoGeneratePayroll() {
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();

    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const employees = await this.prisma.employee.findMany({
      include: {
        salaries: { include: { structure: true } },
      },
    });

    for (const emp of employees) {
      const salary = emp.salaries?.[0];
      if (!salary) continue;

      const existing = await this.prisma.payroll.findFirst({
        where: { employeeId: emp.id, month, year },
      });
      if (existing) continue;

      const holidays = await this.getHolidays(startDate, endDate);
      const workingDays = this.calculateWorkingDays(startDate, endDate, holidays);
      const presentDays = await this.calculatePresentDays(emp.id, startDate, endDate);
      const approvedLeaveDays = await this.calculateApprovedLeaveDays(emp.id, startDate, endDate);

      const payableDays = presentDays + approvedLeaveDays;
      const lopDays = Math.max(workingDays - payableDays, 0);

      const calc = PayrollCalculator.calculate(
        salary.monthlyCTC,
        salary.structure,
        workingDays,
        lopDays,
      );

      await this.savePayrollData({
        emp,
        salary,
        calc,
        month,
        year,
        workingDays,
        presentDays,
        lopDays,
      });
    }
  }

  private async getHolidays(startDate: Date, endDate: Date): Promise<Date[]> {
    const holidayData = await this.prisma.holiday.findMany({
      where: {
        date: { gte: startDate, lte: endDate },
      },
    });
    return holidayData?.map((h) => h.date) || [];
  }

  private calculateWorkingDays(startDate: Date, endDate: Date, holidays: Date[]): number {
    let workingDays = 0;

    for (
      let d = new Date(startDate);
      d <= endDate;
      d.setDate(d.getDate() + 1)
    ) {
      const day = d.getDay();
      const isWeekend = day === 0 || day === 6;

      const isHoliday = holidays.some(
        (h) => h.toDateString() === d.toDateString(),
      );

      if (!isWeekend && !isHoliday) workingDays++;
    }

    return workingDays;
  }

  private async calculatePresentDays(
    employeeId: number,
    startDate: Date,
    endDate: Date,
  ): Promise<number> {
    const attendanceRecords = await this.prisma.attendance.findMany({
      where: {
        employeeId,
        date: { gte: startDate, lte: endDate },
      },
    });

    return attendanceRecords.reduce((presentDays, att) => {
      if (att?.status === 'PRESENT') return presentDays + 1;
      if (att?.status === 'HALF_DAY') return presentDays + 0.5;
      return presentDays;
    }, 0);
  }

  private async calculateApprovedLeaveDays(
    employeeId: number,
    startDate: Date,
    endDate: Date,
  ): Promise<number> {
    const leaves = await this.prisma.leave.findMany({
      where: {
        employeeId,
        status: 'APPROVED',
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });

    return leaves.reduce(
      (totalDays, leave) => totalDays + (leave?.totalDays || 0),
      0,
    );
  }

  private async savePayrollData(payload: SavePayrollPayload) {
    const {
      emp,
      salary,
      calc,
      month,
      year,
      workingDays,
      presentDays,
      lopDays,
    } = payload;

    await this.prisma.payroll.create({
      data: {
        employeeId: emp.id,
        salaryId: salary.id,
        month,
        year,
        workingDays,
        presentDays,
        lopDays,
        basic: calc.basic,
        hra: calc?.hra || 0,
        specialAllowance: calc?.specialAllowance || 0,
        pf: calc?.pf || 0,
        pt: calc?.pt || 0,
        leaveDeduction: calc?.leaveDeduction || 0,
        grossSalary: calc?.gross || 0,
        deductions: calc?.deductions || 0,
        netSalary: calc?.netSalary || 0,
      },
    });
  }
}
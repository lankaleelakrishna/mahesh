import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { MailService } from '../mail/mail.service';
import * as bcrypt from 'bcrypt';

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  private generatePassword(): string {
    return Math.random().toString(36).slice(-8);
  }

  async createEmployee(dto: CreateEmployeeDto, addedByRole: string) {
    const emailExists = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (emailExists !== null) {
      throw new BadRequestException('Email already exists');
    }

    const empExists = await this.prisma.employee.findUnique({
      where: { empCode: dto.empCode },
    });

    if (empExists !== null) {
      throw new BadRequestException('Employee Code already exists');
    }

    const rawPassword = this.generatePassword();
    const hashedPassword = await bcrypt.hash(rawPassword, 10);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        password: hashedPassword,
        role: dto.role,
      },
    });

    await this.prisma.employee.create({
      data: {
        userId: user.id,
        empCode: dto.empCode,
        firstName: dto.firstName,
        lastName: dto.lastName,
        department: dto.department,
        designation: dto.designation,
        isExperienced: dto.isExperienced,
        employmentType: dto.employmentType,
        status: dto.status,
        sourceOfHire: dto.sourceOfHire,
        dateOfJoining:
          dto.dateOfJoining !== undefined
            ? new Date(dto.dateOfJoining)
            : undefined,
        currentExperience:
          dto.currentExperience !== undefined && dto.currentExperience !== null
            ? Number(dto.currentExperience)
            : undefined,
        reportingManager: dto.reportingManager,
        dateOfBirth:
          dto.dateOfBirth !== undefined
            ? new Date(dto.dateOfBirth)
            : undefined,
        age:
          dto.age !== undefined && dto.age !== null
            ? Number(dto.age)
            : undefined,
        gender: dto.gender,
        currentAddress: dto.currentAddress,
        permanentAddress: dto.permanentAddress,
        pincode: dto.pincode,
        city: dto.city,
        maritalStatus: dto.maritalStatus,
        phone: dto.phone,
        personalMobile: dto.personalMobile,
        dateOfExit:
          dto.dateOfExit !== undefined
            ? new Date(dto.dateOfExit)
            : undefined,
        panNumber: dto.panNumber,
        aadharNumber: dto.aadharNumber,
        pfNumber: dto.pfNumber,
        uanNumber: dto.uanNumber,
        bankAccountNumber: dto.bankAccountNumber,
        bankName: dto.bankName,
        ifscCode: dto.ifscCode,
        addedBy: addedByRole,
      },
    });

    await this.mailService.sendEmployeeCredentials(
      dto.email,
      rawPassword,
      dto.firstName,
    );

    return {
      message: 'Employee created successfully',
      username: dto.email,
      password: rawPassword,
      role: dto.role,
    };
  }

  async getAllEmployees() {
    return this.prisma.employee.findMany({
      include: {
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            isActive: true,
          },
        },
      },
    });
  }

  async getMyDetails(userId: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            email: true,
            role: true,
            isActive: true,
          },
        },
        attendances: true,
        leaves: true,
        leaveBalances: true,
        wfhRequests: true,
        salaries: true,
        payrolls: true,
      },
    });

    if (employee === null) {
      throw new BadRequestException('Employee not found');
    }

    return employee;
  }

  async findByEmpCode(empCode: string) {
    if (empCode === undefined || empCode === '') {
      throw new BadRequestException('Employee code is required');
    }

    const employee = await this.prisma.employee.findUnique({
      where: { empCode },
      include: { user: true },
    });

    if (employee === null) {
      throw new BadRequestException('Employee not found');
    }

    return employee;
  }

  private async validateEmpCode(
    empCode?: string,
    currentEmpCode?: string,
  ) {
    if (empCode !== undefined && empCode !== currentEmpCode) {
      const existingByCode = await this.prisma.employee.findUnique({
        where: { empCode },
      });

      if (existingByCode !== null) {
        throw new BadRequestException('Employee code already exists');
      }
    }
  }

  private async validateEmail(
    email?: string,
    currentEmail?: string,
    userId?: number,
  ) {
    if (email !== undefined && email !== currentEmail) {
      const existingEmail = await this.prisma.user.findUnique({
        where: { email },
      });

      if (
        existingEmail !== null &&
        existingEmail.id !== userId
      ) {
        throw new BadRequestException('Email already exists');
      }
    }
  }

  private shouldDeactivateCredentials(
    status: string,
    dateOfExit?: string | Date,
  ): boolean {
    let deactivate = false;

    if (status === 'INACTIVE') {
      deactivate = true;
    }

    if (dateOfExit !== undefined) {
      const exitDate = new Date(dateOfExit);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      exitDate.setHours(0, 0, 0, 0);

      if (exitDate <= today) {
        deactivate = true;
      }
    }

    return deactivate;
  }

  private async updateUser(userId: number, userUpdateData: any) {
    if (Object.keys(userUpdateData).length > 0) {
      await this.prisma.user.update({
        where: { id: userId },
        data: userUpdateData,
      });
    }
  }

  private async upsertMandatoryExperiencedDocs() {
    const mandatoryExperiencedDocs = [
      'Payslip',
      'Experience Letter',
      'Relieving Letter',
    ];

    await Promise.all(
      mandatoryExperiencedDocs.map((name) =>
        this.prisma.documentType.upsert({
          where: { name },
          update: { forExperienced: true },
          create: {
            name,
            isMandatory: true,
            forExperienced: true,
            forFresher: false,
          },
        }),
      ),
    );
  }

  async updateEmployee(
    employeeId: number,
    dto: Partial<CreateEmployeeDto>,
  ) {
    const employee = await this.getEmployeeWithUser(employeeId);

    await this.validateEmployeeData(dto, employee);

    const shouldDeactivateCredentials =
      this.shouldDeactivateCredentials(
        dto.status ?? employee.status,
        dto.dateOfExit,
      );

    await this.updateUserDetails(
      employee.userId,
      dto,
      shouldDeactivateCredentials,
    );

    const employeeUpdateData =
      this.buildEmployeeUpdateData(dto);

    if (Object.keys(employeeUpdateData).length === 0) {
      return { message: 'No updates provided' };
    }

    const updatedEmployee =
      await this.prisma.employee.update({
        where: { id: employeeId },
        data: employeeUpdateData,
      });

    if (dto.isExperienced === true) {
      await this.upsertMandatoryExperiencedDocs();
    }

    return this.buildUpdateResponse(
      updatedEmployee,
      shouldDeactivateCredentials,
    );
  }

  private async getEmployeeWithUser(employeeId: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: { user: true },
    });

    if (employee === null) {
      throw new BadRequestException('Employee not found');
    }

    return employee;
  }

  private async validateEmployeeData(
    dto: Partial<CreateEmployeeDto>,
    employee: any,
  ) {
    await this.validateEmpCode(dto.empCode, employee.empCode);
    await this.validateEmail(
      dto.email,
      employee.user.email,
      employee.userId,
    );
  }

  private async updateUserDetails(
    userId: number,
    dto: Partial<CreateEmployeeDto>,
    shouldDeactivateCredentials: boolean,
  ) {
    const userUpdateData: any = {};

    if (dto.email !== undefined) userUpdateData.email = dto.email;
    if (dto.role !== undefined) userUpdateData.role = dto.role;
    if (shouldDeactivateCredentials === true)
      userUpdateData.isActive = false;

    await this.updateUser(userId, userUpdateData);
  }

  private buildEmployeeUpdateData(
    dto: Partial<CreateEmployeeDto>,
  ) {
    const employeeUpdateData: any = {};

    const setIfDefined = (key: string, value: any) => {
      if (value !== undefined) {
        employeeUpdateData[key] = value;
      }
    };

    setIfDefined('empCode', dto.empCode);
    setIfDefined('firstName', dto.firstName);
    setIfDefined('lastName', dto.lastName);
    setIfDefined('department', dto.department);
    setIfDefined('designation', dto.designation);
    setIfDefined('isExperienced', dto.isExperienced);
    setIfDefined('employmentType', dto.employmentType);
    setIfDefined('status', dto.status);
    setIfDefined('sourceOfHire', dto.sourceOfHire);
    setIfDefined('reportingManager', dto.reportingManager);

    if (dto.currentExperience !== undefined && dto.currentExperience !== null) {
      setIfDefined('currentExperience', Number(dto.currentExperience));
    }

    if (dto.age !== undefined && dto.age !== null) {
      setIfDefined('age', Number(dto.age));
    }

    setIfDefined('gender', dto.gender);
    setIfDefined('currentAddress', dto.currentAddress);
    setIfDefined('permanentAddress', dto.permanentAddress);
    setIfDefined('pincode', dto.pincode);
    setIfDefined('city', dto.city);
    setIfDefined('maritalStatus', dto.maritalStatus);
    setIfDefined('phone', dto.phone);
    setIfDefined('personalMobile', dto.personalMobile);
    setIfDefined('panNumber', dto.panNumber);
    setIfDefined('aadharNumber', dto.aadharNumber);
    setIfDefined('pfNumber', dto.pfNumber);
    setIfDefined('uanNumber', dto.uanNumber);
    setIfDefined('bankAccountNumber', dto.bankAccountNumber);
    setIfDefined('bankName', dto.bankName);
    setIfDefined('ifscCode', dto.ifscCode);

    if (dto.dateOfJoining !== undefined) {
      setIfDefined(
        'dateOfJoining',
        dto.dateOfJoining !== null
          ? new Date(dto.dateOfJoining)
          : null,
      );
    }

    if (dto.dateOfBirth !== undefined) {
      setIfDefined(
        'dateOfBirth',
        dto.dateOfBirth !== null
          ? new Date(dto.dateOfBirth)
          : null,
      );
    }

    if (dto.dateOfExit !== undefined) {
      setIfDefined(
        'dateOfExit',
        dto.dateOfExit !== null
          ? new Date(dto.dateOfExit)
          : null,
      );
    }

    return employeeUpdateData;
  }

  private buildUpdateResponse(
    updatedEmployee: any,
    shouldDeactivateCredentials: boolean,
  ) {
    let message = 'Employee details updated successfully';

    if (shouldDeactivateCredentials === true) {
      message +=
        ' | Employee credentials have been deactivated (isActive: false).';
    }

    return {
      message,
      employee: {
        id: updatedEmployee.id,
        status: updatedEmployee.status,
      },
      credentialsDeactivated: shouldDeactivateCredentials,
    };
  }

  async getEmployeeDetailsById(employeeId: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            isActive: true,
          },
        },
        attendances: true,
        leaves: true,
        leaveBalances: true,
        wfhRequests: true,
        documents: true,
        salaries: true,
        payrolls: true,
      },
    });

    if (employee === null) {
      throw new BadRequestException('Employee not found');
    }

    return employee;
  }

  async getEmployeeIdByUserId(userId: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (employee === null) {
      throw new BadRequestException(
        'Employee record not found for this user',
      );
    }

    return { employeeId: employee.id };
  }
}
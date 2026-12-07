import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ReopenSupportTicketDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  version?: number;
}

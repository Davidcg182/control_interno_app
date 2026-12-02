import { err, ok, type Result } from '@app/kernel/result';

export class Entity {
  readonly id: string;
  readonly name: string;

  private constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }

  static create(input: { id: string; name: string }): Result<Entity, 'empty_name'> {
    const name = input.name.trim();
    if (name === '') return err('empty_name');
    return ok(new Entity(input.id, name));
  }
}
